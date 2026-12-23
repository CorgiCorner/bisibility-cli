import type {
  AiSearchDimensionInput,
  AiSearchMetrics,
  AiSearchPeriodInput,
  AiSearchTypeInput,
  BisibilityClient,
  GetAiSearchPerformanceOptions,
  ProjectId,
} from "@bisibility/sdk";
import { CliError, type CommandContext, parsePositiveInt } from "../context.js";
import { renderJson, renderKeyValues, renderTable } from "../format.js";
import { type ParsedArgs, getStringFlag, hasFlag } from "../parser.js";

const DIMENSIONS: readonly AiSearchDimensionInput[] = ["date", "page", "country", "device"];
const PERIODS: readonly AiSearchPeriodInput[] = ["7", "28", "90"];
const SEARCH_TYPES: readonly AiSearchTypeInput[] = ["web", "webMultimodal", "discover"];

function choice<T extends string>(args: ParsedArgs, flag: string, values: readonly T[]) {
  const value = getStringFlag(args, flag);
  if (value === undefined) return undefined;
  if (!(values as readonly string[]).includes(value)) {
    throw new CliError(`--${flag} must be one of: ${values.join(", ")}.`);
  }
  return value as T;
}

function aiSearchOptions(args: ParsedArgs): GetAiSearchPerformanceOptions {
  const startDate = getStringFlag(args, "start-date");
  const endDate = getStringFlag(args, "end-date");
  const period = choice(args, "period", PERIODS);
  if (Boolean(startDate) !== Boolean(endDate)) {
    throw new CliError("Pass both --start-date and --end-date, or use --period.");
  }
  if (period && startDate) throw new CliError("Pass either --period or dates, not both.");
  const limit = parsePositiveInt(getStringFlag(args, "limit"), "--limit", 50);
  if (limit > 200) throw new CliError("--limit must not exceed 200.");
  const offset = Number(getStringFlag(args, "offset") ?? 0);
  if (!Number.isInteger(offset) || offset < 0 || offset > 10_000) {
    throw new CliError("--offset must be an integer from 0 through 10000.");
  }
  const property = getStringFlag(args, "property");
  if (property !== undefined && (property === "" || [...property].length > 300)) {
    throw new CliError("--property must contain 1 to 300 characters.");
  }
  const dimension = choice(args, "dimension", DIMENSIONS);
  const searchType = choice(args, "search-type", SEARCH_TYPES);
  return {
    ...(dimension ? { dimension } : {}),
    ...(startDate && endDate ? { endDate, startDate } : {}),
    limit,
    offset,
    ...(period ? { period } : {}),
    ...(property ? { property } : {}),
    ...(searchType ? { searchType } : {}),
  };
}

function percent(ctr: AiSearchMetrics["ctr"]) {
  return ctr === null ? null : `${(ctr * 100).toFixed(2)}%`;
}

export async function aiSearchPerformance(
  ctx: CommandContext,
  client: BisibilityClient,
  projectId: ProjectId,
) {
  const result = await client.analytics.aiSearch.get(projectId, aiSearchOptions(ctx.args));
  if (hasFlag(ctx.args, "json")) return renderJson(result);
  const table = renderTable(result.rows, [
    { header: result.dimension, value: (row) => row.key },
    { header: "Clicks", value: (row) => row.clicks },
    { header: "Impressions", value: (row) => row.impressions },
    { header: "CTR", value: (row) => percent(row.ctr) },
  ]);
  return `${table}\n${renderKeyValues([
    ["property", result.property],
    ["search type", result.search_type],
    ["period", `${result.start_date} to ${result.end_date}`],
    ["total clicks", result.totals.clicks],
    ["total impressions", result.totals.impressions],
    ["total CTR", percent(result.totals.ctr)],
    ["data through", result.coverage.data_through],
    ["complete period", result.coverage.fully_covered ? "yes" : "no"],
    ["next offset", result.result.next_offset],
  ])}`;
}
