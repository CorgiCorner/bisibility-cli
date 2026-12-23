export type FlagPrimitive = boolean | string;

export type ParsedArgs = {
  flags: Map<string, FlagPrimitive[]>;
  positionals: string[];
};

const aliases = new Map<string, string>([
  ["-c", "config"],
  ["-f", "format"],
  ["-h", "help"],
  ["-o", "output"],
  ["-p", "project"],
  ["-v", "version"],
]);

export const booleanFlags = new Set([
  "preview",
  "all",
  "async",
  "clear-city",
  "clear-cron-expression",
  "clear-intent",
  "clear-target-url",
  "clear-topic",
  "check",
  "clickstream",
  "csv",
  "disabled",
  "dry-run",
  "estimate",
  "fresh",
  "global",
  "help",
  "json",
  "no-history",
  "offline",
  "off",
  "no-subdomains",
  "page",
  "primary",
  "revoke",
  "use",
  "version",
  "yes",
]);

export const valueFlags = new Set([
  "review-json",
  "as-of",
  "report-version",
  "stream",
  "basis",
  "segment",
  "api-key",
  "alert-email",
  "alert-in-app",
  "alert-slack",
  "alert-webhook",
  "base-url",
  "cadence-grace-ms",
  "change-pct",
  "channel",
  "channels",
  "check-email",
  "check-in-app",
  "check-notification-setting",
  "check-notification-top-n",
  "check-notification-position-move",
  "provider-incident-in-app",
  "city",
  "cloud-url",
  "competitor-domain",
  "connection",
  "config",
  "config-file",
  "config-json",
  "condition",
  "condition-type",
  "cost-per-check",
  "country",
  "credential",
  "cron-expression",
  "cursor",
  "device",
  "dimension",
  "devices",
  "domain",
  "email",
  "enabled",
  "endpoint",
  "end-date",
  "expected-policy-epoch",
  "expires",
  "format",
  "frequency",
  "file",
  "from",
  "granularity",
  "happened-at",
  "history-limit",
  "id",
  "idempotency-key",
  "ids",
  "import-email",
  "import-in-app",
  "input-json",
  "intent",
  "invite-email",
  "invite-in-app",
  "jitter-minutes",
  "keyword",
  "keyword-id",
  "keyword-ids",
  "keyword-limit",
  "keywords",
  "kind",
  "label",
  "language-code",
  "limit",
  "login",
  "location",
  "location-code",
  "location-key",
  "locations",
  "manual-ttl-ms",
  "max-cost",
  "mode",
  "name",
  "option",
  "offset",
  "out",
  "output",
  "payload",
  "path",
  "page-limit",
  "paths",
  "period",
  "plan",
  "project",
  "property",
  "priority",
  "provider",
  "provider-api-key",
  "provider-id",
  "provider-policy",
  "query",
  "range",
  "role",
  "scope",
  "search",
  "search-type",
  "secret",
  "serp-depth",
  "serp-feature",
  "severity",
  "since",
  "snapshot-ref",
  "sort",
  "source",
  "start-date",
  "state",
  "status",
  "tag",
  "tags",
  "target-id",
  "target-ids",
  "target-type",
  "target-url",
  "threshold-position",
  "time-of-day",
  "timezone",
  "tracking-scope",
  "to",
  "token",
  "top-n",
  "topic",
  "type",
  "until",
  "url",
  "view",
]);

export class ArgParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ArgParseError";
  }
}

function normalizeFlagName(raw: string) {
  return raw.replace(/^--?/, "");
}

function pushFlag(flags: Map<string, FlagPrimitive[]>, name: string, value: FlagPrimitive) {
  const current = flags.get(name);
  if (current) {
    current.push(value);
    return;
  }
  flags.set(name, [value]);
}

const TRUE_FLAG_VALUES = new Set(["true", "1", "yes", "on"]);
const FALSE_FLAG_VALUES = new Set(["false", "0", "no", "off"]);

function parseBooleanFlagValue(name: string, rawValue: string): boolean {
  const normalized = rawValue.toLowerCase();
  if (TRUE_FLAG_VALUES.has(normalized)) return true;
  if (FALSE_FLAG_VALUES.has(normalized)) return false;
  throw new ArgParseError(
    `Option --${name} expects a boolean value (true|false|1|0|yes|no|on|off).`,
  );
}

function parseLongOption(
  argv: readonly string[],
  index: number,
  token: string,
  flags: Map<string, FlagPrimitive[]>,
) {
  const equalsIndex = token.indexOf("=");
  const rawName = equalsIndex >= 0 ? token.slice(0, equalsIndex) : token;
  const name = normalizeFlagName(rawName);
  if (!name) {
    throw new ArgParseError("Invalid empty option name.");
  }
  if (!booleanFlags.has(name) && !valueFlags.has(name)) {
    throw new ArgParseError(`Unknown long option --${name}.`);
  }
  if (equalsIndex >= 0) {
    const rawValue = token.slice(equalsIndex + 1);
    if (booleanFlags.has(name)) {
      pushFlag(flags, name, parseBooleanFlagValue(name, rawValue));
    } else {
      pushFlag(flags, name, rawValue);
    }
    return index;
  }
  if (booleanFlags.has(name)) {
    pushFlag(flags, name, true);
    return index;
  }
  const next = argv[index + 1];
  if (next === undefined || (next.startsWith("-") && next !== "-")) {
    if (valueFlags.has(name)) {
      throw new ArgParseError(`Option --${name} requires a value.`);
    }
    pushFlag(flags, name, true);
    return index;
  }
  pushFlag(flags, name, next);
  return index + 1;
}

function parseShortOption(
  argv: readonly string[],
  index: number,
  token: string,
  flags: Map<string, FlagPrimitive[]>,
) {
  const alias = aliases.get(token);
  if (!alias) {
    throw new ArgParseError(`Unknown short option ${token}.`);
  }
  if (booleanFlags.has(alias)) {
    pushFlag(flags, alias, true);
    return index;
  }
  const next = argv[index + 1];
  if (next === undefined || (next.startsWith("-") && next !== "-")) {
    throw new ArgParseError(`Option ${token} requires a value.`);
  }
  pushFlag(flags, alias, next);
  return index + 1;
}

export function parseArgv(argv: readonly string[]): ParsedArgs {
  const flags = new Map<string, FlagPrimitive[]>();
  const positionals: string[] = [];

  let index = 0;
  while (index < argv.length) {
    const token = argv[index];
    if (token === undefined) {
      index += 1;
      continue;
    }
    if (token === "--") {
      positionals.push(...argv.slice(index + 1));
      break;
    }
    if (!token.startsWith("-") || token === "-") {
      positionals.push(token);
      index += 1;
      continue;
    }

    const lastConsumedIndex = token.startsWith("--")
      ? parseLongOption(argv, index, token, flags)
      : parseShortOption(argv, index, token, flags);
    index = lastConsumedIndex + 1;
  }

  return { flags, positionals };
}

export function hasFlag(args: ParsedArgs, name: string) {
  const values = args.flags.get(name);
  if (!values || values.length === 0) return false;
  return values.at(-1) !== false;
}

export function getStringFlag(args: ParsedArgs, name: string) {
  const values = args.flags.get(name);
  const value = values?.at(-1);
  return typeof value === "string" ? value : undefined;
}

export function getStringFlags(args: ParsedArgs, name: string) {
  return (args.flags.get(name) ?? []).filter((value): value is string => typeof value === "string");
}
