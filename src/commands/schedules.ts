import type {
  CreateScheduleInput,
  JsonObject,
  KeywordBulkItemResult,
  KeywordBulkResponse,
  KeywordId,
  ListSchedulesOptions,
  PreviewScheduleInput,
  RankScheduleCadencePatch,
  RankScheduleId,
  RankScheduleSettingsPatch,
  RequestOptions,
  Schedule,
  ScheduleChangePreview,
  ScheduleId,
  ScheduleKindFilter,
  ScheduleReviewSubmission,
  ScheduleStateFilter,
  UpdateScheduleInput,
} from "@bisibility/sdk";
import { renderJson, renderKeyValues, renderTable } from "../format.js";
import { type ParsedArgs, getStringFlag, hasFlag } from "../parser.js";
import { PUBLIC_ID_PATTERN, assertPublicId, publicIdList } from "../public-id.js";

import {
  CliError,
  type Client,
  type CommandContext,
  parseBoolean,
  parseFrequency,
  parseJsonObject,
  parseOptionalPositiveInt,
  promptForConfirmation,
  required,
  resolveProjectId,
  settingsAndClient,
  stringListFromArgs,
} from "../context.js";

type ProjectId = Awaited<ReturnType<typeof resolveProjectId>>;

const SCHEDULE_KINDS: readonly ScheduleKindFilter[] = [
  "rank",
  "local_monitor",
  "ai",
  "domain_rating",
  "search_console_import",
  "page_indexing",
  "sitemap_fetch",
];
const SCHEDULE_STATES: readonly ScheduleStateFilter[] = ["active", "paused", "archived"];
const SCHEDULE_ID_PREFIXES = ["sch", "ais", "lmn", "dsy"] as const;
const SERP_DEPTHS = [10, 20, 50, 100] as const;
const RANK_FLAGS = ["frequency", "time-of-day", "jitter-minutes", "serp-depth", "provider-policy"];
const AI_FLAGS = ["config-json", "enabled"];
const SHARED_FLAGS = ["name", "cron-expression", "clear-cron-expression", "timezone"];

export const SCHEDULE_RESTORE_UNAVAILABLE =
  "The Bisibility API has no operation to restore an archived schedule yet. Restore it in the Bisibility app.";

function scheduleId(value: string | undefined): ScheduleId {
  const id = required(value, "Pass a schedule ID.");
  const prefix = id.slice(0, id.indexOf("_"));
  if (
    !PUBLIC_ID_PATTERN.test(id) ||
    !(SCHEDULE_ID_PREFIXES as readonly string[]).includes(prefix)
  ) {
    throw new CliError(
      "Schedule ID must be a sch_, ais_, lmn_, or dsy_ public ID with a lowercase 24-character suffix.",
    );
  }
  return id as ScheduleId;
}

function oneOf<T extends string | number>(
  value: string | undefined,
  allowed: readonly T[],
  name: string,
): T | undefined {
  if (value === undefined) return undefined;
  const match = allowed.find((item) => String(item) === value);
  if (match === undefined) throw new CliError(`${name} must be one of ${allowed.join(", ")}.`);
  return match;
}

function formatCents(cents: number | null | undefined) {
  if (cents === null || cents === undefined) return "unknown";
  return `$${(cents / 100).toFixed(2)}/month`;
}

function targetSummary(schedule: Schedule) {
  const summary = schedule.target_summary ?? {};
  const parts = Object.entries(summary)
    .filter((entry): entry is [string, number] => typeof entry[1] === "number")
    .map(([key, count]) => `${count} ${key}`);
  return parts.length ? parts.join(", ") : undefined;
}

function scheduleColumns() {
  return [
    { header: "id", value: (schedule: Schedule) => schedule.id },
    { header: "kind", value: (schedule: Schedule) => schedule.kind },
    { header: "name", value: (schedule: Schedule) => schedule.name },
    { header: "state", value: (schedule: Schedule) => schedule.state },
    { header: "frequency", value: (schedule: Schedule) => schedule.cadence?.frequency },
    { header: "next_run", value: (schedule: Schedule) => schedule.next_run_at },
    {
      header: "monthly_cost",
      value: (schedule: Schedule) =>
        schedule.monthly_cost_estimate_cents === null
          ? undefined
          : formatCents(schedule.monthly_cost_estimate_cents),
    },
    { header: "targets", value: targetSummary },
  ];
}

export function scheduleSummary(schedule: Schedule) {
  return renderKeyValues([
    ["schedule", schedule.id],
    ["kind", schedule.kind],
    ["group", schedule.group],
    ["name", schedule.name],
    ["state", schedule.state],
    ["state reason", schedule.state_reason],
    ["frequency", schedule.cadence?.frequency],
    ["cron", schedule.cadence?.cron_expression],
    ["time of day", schedule.cadence?.time_of_day],
    ["timezone", schedule.cadence?.timezone],
    ["next run", schedule.next_run_at],
    ["last run", schedule.last_run_at],
    ["last run status", schedule.last_run_status],
    [
      "monthly cost",
      schedule.monthly_cost_estimate_cents === null
        ? undefined
        : formatCents(schedule.monthly_cost_estimate_cents),
    ],
    ["targets", targetSummary(schedule)],
  ]);
}

function previewSummary(preview: ScheduleChangePreview) {
  return renderKeyValues([
    ["cost before", formatCents(preview.cost_before_cents)],
    ["cost after", formatCents(preview.cost_after_cents)],
    ["review required", preview.requires_review ? "yes" : "no"],
    ["review reasons", preview.review_reasons.join(", ")],
    ["plan capacity", preview.capacity?.exceeded ? "exceeded" : undefined],
  ]);
}

function raisesCost(preview: ScheduleChangePreview) {
  if (preview.requires_review) return true;
  const after = preview.cost_after_cents;
  return after !== null && after > (preview.cost_before_cents ?? 0);
}

function writeOptions(ctx: CommandContext, headers?: Record<string, string>): RequestOptions {
  const idempotencyKey = getStringFlag(ctx.args, "idempotency-key");
  return {
    ...(headers ? { headers } : {}),
    ...(idempotencyKey ? { idempotencyKey } : {}),
  };
}

async function confirmIncrease(ctx: CommandContext) {
  if (hasFlag(ctx.args, "yes")) return;
  const ask = ctx.deps.confirm ?? promptForConfirmation;
  const answer = await ask("Apply this change and accept the new recurring cost?");
  if (answer === undefined) {
    throw new CliError(
      "This change raises recurring cost and needs confirmation. Review the cost above, then run the command again with --yes.",
    );
  }
  if (!answer) {
    throw new CliError("Schedule change cancelled. Nothing was changed.");
  }
}

/** Previews a change and, before raising recurring cost, asks and returns the review to submit. */
async function reviewedChange(
  ctx: CommandContext,
  client: Client,
  projectId: ProjectId,
  input: PreviewScheduleInput,
): Promise<ScheduleReviewSubmission | undefined> {
  const preview = await client.schedules.preview(projectId, input);
  if (!raisesCost(preview)) return undefined;
  ctx.progress(`Schedule change preview:\n${previewSummary(preview)}`);
  if (preview.requires_review && !preview.preview_token) {
    throw new CliError(
      "The API requires a review for this change but returned no preview token. Make this change in the Bisibility app.",
    );
  }
  await confirmIncrease(ctx);
  if (!preview.requires_review || !preview.preview_token) return undefined;
  return {
    expected_revision: preview.expected_revision,
    preview_token: preview.preview_token,
    window_start: preview.window_start,
  };
}

function hasAnyFlag(args: ParsedArgs, names: readonly string[]) {
  return names.some((name) => args.flags.has(name));
}

function cadencePatch(args: ParsedArgs): RankScheduleCadencePatch {
  const cadence: RankScheduleCadencePatch = {};
  const frequency = parseFrequency(getStringFlag(args, "frequency"), "--frequency");
  const cron = getStringFlag(args, "cron-expression");
  const timeOfDay = getStringFlag(args, "time-of-day");
  const timezone = getStringFlag(args, "timezone");
  const jitter = getStringFlag(args, "jitter-minutes");
  if (frequency) cadence.frequency = frequency;
  if (cron !== undefined) cadence.cron_expression = cron;
  if (hasFlag(args, "clear-cron-expression")) {
    if (cron !== undefined) {
      throw new CliError("Pass either --cron-expression or --clear-cron-expression, not both.");
    }
    cadence.cron_expression = null;
  }
  if (timeOfDay !== undefined) cadence.time_of_day = timeOfDay;
  if (timezone !== undefined) cadence.timezone = timezone;
  if (jitter !== undefined) {
    const minutes = Number(jitter);
    if (!Number.isInteger(minutes) || minutes < 0 || minutes > 120) {
      throw new CliError("--jitter-minutes must be an integer from 0 through 120.");
    }
    cadence.jitter_minutes = minutes;
  }
  return cadence;
}

function rankSettingsPatch(args: ParsedArgs): RankScheduleSettingsPatch | undefined {
  const depth = oneOf(getStringFlag(args, "serp-depth"), SERP_DEPTHS, "--serp-depth");
  const policy = getStringFlag(args, "provider-policy");
  if (depth === undefined && policy === undefined) return undefined;
  return {
    ...(depth !== undefined ? { serp_depth: depth } : {}),
    ...(policy !== undefined ? { provider_policy: policy } : {}),
  };
}

function aiConfiguration(args: ParsedArgs) {
  const raw = getStringFlag(args, "config-json");
  return raw === undefined ? undefined : (parseJsonObject(raw, "--config-json") as JsonObject);
}

function aiFields(args: ParsedArgs) {
  if (hasAnyFlag(args, RANK_FLAGS)) {
    throw new CliError(
      "AI schedules take --name, --cron-expression, --timezone, and --config-json; rank cadence and settings flags do not apply.",
    );
  }
  if (hasFlag(args, "clear-cron-expression")) {
    throw new CliError("AI schedules always need a cron expression.");
  }
  const name = getStringFlag(args, "name");
  const cron = getStringFlag(args, "cron-expression");
  const timezone = getStringFlag(args, "timezone");
  const configuration = aiConfiguration(args);
  return {
    ...(name !== undefined ? { name } : {}),
    ...(cron !== undefined ? { cron } : {}),
    ...(timezone !== undefined ? { timezone } : {}),
    ...(configuration !== undefined ? { configuration } : {}),
  };
}

function inputJsonBody(args: ParsedArgs, flags: readonly string[]) {
  const raw = getStringFlag(args, "input-json");
  if (raw === undefined) return undefined;
  if (hasAnyFlag(args, flags)) {
    throw new CliError("Pass either --input-json or schedule flags, not both.");
  }
  return parseJsonObject(raw, "--input-json");
}

function createInput(args: ParsedArgs): CreateScheduleInput {
  const body = inputJsonBody(args, ["kind", ...RANK_FLAGS, ...AI_FLAGS, ...SHARED_FLAGS]);
  const kind = body ? body.kind : getStringFlag(args, "kind");
  if (kind !== "rank" && kind !== "ai") {
    throw new CliError(
      "schedules create requires --kind rank or ai. Data sync and local monitor schedules are managed by their integrations.",
    );
  }
  if (body) return body as unknown as CreateScheduleInput;
  const name = required(getStringFlag(args, "name"), "schedules create requires --name.");
  if (kind === "rank") {
    if (hasAnyFlag(args, AI_FLAGS)) {
      throw new CliError("--config-json and --enabled apply to AI schedules.");
    }
    const { frequency, ...cadence } = cadencePatch(args);
    if (!frequency) throw new CliError("Rank schedules require --frequency.");
    if (cadence.cron_expression === null) {
      throw new CliError("--clear-cron-expression applies to schedules update.");
    }
    const settings = rankSettingsPatch(args);
    return { kind, name, cadence: { ...cadence, frequency }, ...(settings ? { settings } : {}) };
  }
  const { cron, timezone, configuration } = aiFields(args);
  if (cron === undefined || timezone === undefined || configuration === undefined) {
    throw new CliError("AI schedules require --cron-expression, --timezone, and --config-json.");
  }
  const enabled = parseBoolean(getStringFlag(args, "enabled"), "--enabled");
  return {
    kind,
    name,
    cron,
    timezone,
    configuration,
    ...(enabled !== undefined ? { enabled } : {}),
  };
}

function updateInput(args: ParsedArgs, id: ScheduleId): UpdateScheduleInput {
  const body = inputJsonBody(args, [...RANK_FLAGS, ...AI_FLAGS, ...SHARED_FLAGS]);
  if (body) return body as unknown as UpdateScheduleInput;
  if (id.startsWith("lmn_") || id.startsWith("dsy_")) {
    throw new CliError(
      "Local monitor and data sync schedules accept only pause, resume, or archive here.",
    );
  }
  if (hasFlag(args, "enabled")) {
    throw new CliError("Use schedules pause or schedules resume to change the schedule state.");
  }
  if (id.startsWith("ais_")) {
    const fields = aiFields(args);
    if (Object.keys(fields).length === 0) throw new CliError("Pass at least one schedule change.");
    return { kind: "ai", ...fields };
  }
  if (hasFlag(args, "config-json")) {
    throw new CliError("--config-json applies to AI schedules.");
  }
  const name = getStringFlag(args, "name");
  const cadence = cadencePatch(args);
  const settings = rankSettingsPatch(args);
  const input = {
    kind: "rank" as const,
    ...(name !== undefined ? { name } : {}),
    ...(Object.keys(cadence).length ? { cadence } : {}),
    ...(settings ? { settings } : {}),
  };
  if (Object.keys(input).length === 1) throw new CliError("Pass at least one schedule change.");
  return input;
}

function stateInput(action: string, id: ScheduleId): UpdateScheduleInput {
  if (action === "pause") return { state: "paused" };
  if (action === "resume") {
    if (id.startsWith("lmn_")) {
      throw new CliError(
        "Resuming a local monitor needs approval in the Bisibility app. Resume it there.",
      );
    }
    return { state: "active" };
  }
  if (id.startsWith("dsy_")) {
    throw new CliError("Data sync schedules cannot be archived. Pause them instead.");
  }
  return { state: "archived" };
}

function scheduleOutput(ctx: CommandContext, schedule: Schedule) {
  return hasFlag(ctx.args, "json") ? renderJson(schedule) : scheduleSummary(schedule);
}

function previewOutput(ctx: CommandContext, preview: ScheduleChangePreview) {
  if (hasFlag(ctx.args, "json")) return renderJson(preview);
  return `Dry run: nothing was changed.\n${previewSummary(preview)}`;
}

function listOptions(args: ParsedArgs): ListSchedulesOptions {
  const kind = oneOf(getStringFlag(args, "kind"), SCHEDULE_KINDS, "--kind");
  const state = oneOf(getStringFlag(args, "state"), SCHEDULE_STATES, "--state");
  const limit = parseOptionalPositiveInt(getStringFlag(args, "limit"), "--limit");
  if (limit !== undefined && limit > 200) throw new CliError("--limit must be 200 or less.");
  const cursor = getStringFlag(args, "cursor");
  return {
    ...(kind ? { kind } : {}),
    ...(state ? { state } : {}),
    ...(limit !== undefined ? { limit } : {}),
    ...(cursor ? { cursor } : {}),
  };
}

function moveTarget(args: ParsedArgs): RankScheduleId | null {
  const target = required(
    getStringFlag(args, "to"),
    "schedules move requires --to <schedule-id|manual>.",
  );
  if (target === "manual") return null;
  return assertPublicId(target, "sch", "--to schedule ID");
}

function moveKeywordIds(ctx: CommandContext, positionals: readonly string[]): KeywordId[] {
  const values = [
    ...new Set([...positionals, ...stringListFromArgs(ctx.args, "keyword-id", "keyword-ids")]),
  ];
  if (values.length === 0) {
    throw new CliError("schedules move requires at least one keyword ID.");
  }
  return publicIdList(values, "kw", "Keyword ID");
}

function moveColumns() {
  return [
    { header: "keyword_id", value: (row: KeywordBulkItemResult) => row.keyword_id },
    { header: "status", value: (row: KeywordBulkItemResult) => row.status },
  ];
}

function moveOutput(ctx: CommandContext, result: KeywordBulkResponse) {
  return hasFlag(ctx.args, "json")
    ? renderJson(result)
    : renderTable(result.results, moveColumns());
}

type WritePlan<T> = {
  preview: PreviewScheduleInput;
  /** Pause and archive never raise cost, so they are previewed only for --dry-run. */
  lowersCost?: boolean;
  write: (review?: ScheduleReviewSubmission) => Promise<T>;
  render: (result: T) => string;
};

async function runWrite<T>(
  ctx: CommandContext,
  client: Client,
  projectId: ProjectId,
  plan: WritePlan<T>,
) {
  if (hasFlag(ctx.args, "dry-run")) {
    return previewOutput(ctx, await client.schedules.preview(projectId, plan.preview));
  }
  const review = plan.lowersCost
    ? undefined
    : await reviewedChange(ctx, client, projectId, plan.preview);
  return plan.render(await plan.write(review));
}

export async function commandSchedules(ctx: CommandContext, rest: readonly string[]) {
  const [action = "list", ...actionRest] = rest;
  if (action === "restore") {
    scheduleId(actionRest[0]);
    throw new CliError(SCHEDULE_RESTORE_UNAVAILABLE);
  }
  const validActions = ["list", "show", "create", "update", "pause", "resume", "archive", "move"];
  if (!validActions.includes(action)) {
    throw new CliError(
      "Schedules command must be list, show, create, update, pause, resume, archive, restore, or move.",
    );
  }
  const { client, settings } = await settingsAndClient(ctx);
  const projectId = await resolveProjectId(client, ctx, settings.projectId);

  if (action === "list") {
    const page = await client.schedules.list(projectId, listOptions(ctx.args));
    if (hasFlag(ctx.args, "json")) return renderJson(page);
    const next = page.meta.next_cursor ? `Next cursor: ${page.meta.next_cursor}\n` : "";
    return `${renderTable(page.data, scheduleColumns())}${next}`;
  }

  if (action === "show") {
    const id = scheduleId(actionRest[0]);
    return scheduleOutput(ctx, await client.schedules.get(projectId, id));
  }

  if (action === "move") {
    const scheduleTarget = moveTarget(ctx.args);
    const keywordIds = moveKeywordIds(ctx, actionRest);
    return runWrite(ctx, client, projectId, {
      preview: { operation: "set_schedule", keyword_ids: keywordIds, schedule_id: scheduleTarget },
      write: (review) =>
        client.keywords.setSchedule(
          { keyword_ids: keywordIds, schedule_id: scheduleTarget, ...(review ? { review } : {}) },
          writeOptions(ctx, { "X-Bisibility-Project": projectId }),
        ),
      render: (result) => moveOutput(ctx, result),
    });
  }

  if (action === "create") {
    const input = createInput(ctx.args);
    return runWrite(ctx, client, projectId, {
      preview: { operation: "create", schedule: input },
      write: (review) =>
        client.schedules.create(
          projectId,
          { ...input, ...(review ? { review } : {}) } as CreateScheduleInput,
          writeOptions(ctx),
        ),
      render: (result) => scheduleOutput(ctx, result),
    });
  }

  const id = scheduleId(actionRest[0]);
  const input = action === "update" ? updateInput(ctx.args, id) : stateInput(action, id);
  return runWrite(ctx, client, projectId, {
    preview: { operation: "update", schedule_id: id, schedule: input },
    lowersCost: action === "pause" || action === "archive",
    write: (review) =>
      client.schedules.update(
        projectId,
        id,
        { ...input, ...(review ? { review } : {}) } as UpdateScheduleInput,
        writeOptions(ctx),
      ),
    render: (result) => scheduleOutput(ctx, result),
  });
}

export const handlers = { default: commandSchedules };
