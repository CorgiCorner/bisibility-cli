import {
  BisibilityNetworkError,
  type FindKeywordWeakSpotsInput,
  type KeywordWeakSpotsResponse,
  type KeywordWeakSpotsRow,
} from "@bisibility/sdk";
import { CliError, type CommandContext, resolveProjectId, settingsAndClient } from "../context.js";
import { renderJson, renderKeyValues, renderTable } from "../format.js";
import { getStringFlag, hasFlag } from "../parser.js";
import { optionalPublicId } from "../public-id.js";
import { keywordsFromFlags } from "./keywords.js";

const MAX_KEYWORDS = 100;
const MAX_KEYWORD_LENGTH = 80;

function maxCostCents(value: string | undefined) {
  if (value === undefined) return undefined;
  const cents = Number(value);
  if (value.trim() === "" || !Number.isInteger(cents) || cents < 0) {
    throw new CliError("--max-cost must be a whole number of cents, 0 or more.");
  }
  return cents;
}

async function weakSpotsInput(ctx: CommandContext): Promise<FindKeywordWeakSpotsInput> {
  const keywords = await keywordsFromFlags(ctx, MAX_KEYWORDS, "The weak spots check");
  const long = keywords.find((keyword) => [...keyword].length > MAX_KEYWORD_LENGTH);
  if (long) {
    throw new CliError(
      `Each keyword must contain at most ${MAX_KEYWORD_LENGTH} characters: ${long}`,
    );
  }
  const connectionId = optionalPublicId(
    getStringFlag(ctx.args, "connection"),
    "conn",
    "Connection ID",
  );
  const locationKey = getStringFlag(ctx.args, "location-key");
  // An unset shell variable would otherwise buy results for the default market.
  if (locationKey?.trim() === "") throw new CliError("--location-key cannot be empty.");
  const maxCost = maxCostCents(getStringFlag(ctx.args, "max-cost"));
  return {
    ...(connectionId ? { connection_id: connectionId } : {}),
    estimate_only: hasFlag(ctx.args, "estimate"),
    fresh: hasFlag(ctx.args, "fresh"),
    keywords,
    ...(locationKey ? { location_key: locationKey } : {}),
    ...(maxCost === undefined ? {} : { max_cost_cents: maxCost }),
  };
}

function weakSpotsLabel(row: KeywordWeakSpotsRow) {
  if (!row.weak_spots) return "not checked";
  const { count, unknown_count: unknown } = row.weak_spots;
  return unknown > 0 ? `${count} (${unknown} unknown)` : String(count);
}

function weakSites(row: KeywordWeakSpotsRow) {
  const threshold = row.weak_spots?.threshold;
  if (threshold === undefined) return null;
  return (row.serp_strength?.results ?? [])
    .filter((site) => !site.own && site.domain_rank !== null && site.domain_rank < threshold)
    .map((site) => `#${site.position} ${site.domain ?? "unknown site"} (${site.domain_rank})`)
    .join(", ");
}

function weakSpotsOutput(response: KeywordWeakSpotsResponse, fresh: boolean) {
  const table = renderTable(response.rows, [
    { header: "Keyword", value: (row) => row.keyword },
    { header: "Weak spots", value: weakSpotsLabel },
    { header: "Weak sites (domain rank)", value: weakSites },
    { header: "Checked", value: (row) => row.serp_strength?.checked_at },
  ]);
  const summary = renderKeyValues([
    ["from storage", response.cached_count],
    ["checked now", response.checked_count],
    ["failed", response.failed_count],
    ["provider", response.provider],
    ["cost cents", response.cost_cents],
  ]);
  const retry = fresh ? "Run the command again without --fresh" : "Run the command again";
  const missing = [
    ...(response.failed_count > 0 ? ["Some keywords could not be checked."] : []),
    ...(response.ranks_unavailable ? ["Some domain ranks could not be read."] : []),
  ];
  const notice =
    missing.length > 0
      ? `\n${missing.join(" ")} ${retry} to request only what is missing. That can cost money.\n`
      : "";
  return `${table}\n${summary}${notice}`;
}

function estimateOutput(response: KeywordWeakSpotsResponse) {
  return renderKeyValues([
    ["from storage", response.cached_count],
    ["to check", response.checked_count_estimate],
    ["provider", response.provider],
    ["maximum cost cents", response.estimated_cost_cents],
  ]);
}

export async function commandKeywordsWeakSpots(ctx: CommandContext, rest: readonly string[]) {
  if (rest.length > 0) throw new CliError("Pass keywords with --keywords or --file.");
  // These flags mean "do not act" in other commands. Here an ignored one would buy a check.
  for (const flag of ["dry-run", "offline", "preview"]) {
    if (hasFlag(ctx.args, flag)) {
      throw new CliError(`--${flag} is not supported here. Use --estimate for a free estimate.`);
    }
  }
  const input = await weakSpotsInput(ctx);
  const { client, settings } = await settingsAndClient(ctx);
  const projectId = await resolveProjectId(client, ctx, settings.projectId);
  const response = await client.keywords.weakSpots.find(projectId, input).catch((error) => {
    if (input.estimate_only || !(error instanceof BisibilityNetworkError)) throw error;
    throw new CliError(
      `${error.message} The check may still be running and may have been charged. Wait a few minutes, then run the command again without --fresh: results that were already bought are read from storage.`,
    );
  });
  if (!input.estimate_only && response.cost_cents > 0) {
    ctx.stderr.push(
      `Paid check: DataForSEO cost $${(response.cost_cents / 100).toFixed(4)} (results stored for 7 days).\n`,
    );
  }
  if (hasFlag(ctx.args, "json")) return renderJson(response);
  return input.estimate_only
    ? estimateOutput(response)
    : weakSpotsOutput(response, input.fresh === true);
}
