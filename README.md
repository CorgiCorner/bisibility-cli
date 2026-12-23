# @bisibility/cli

> Part of [bisibility](https://github.com/CorgiCorner/bisibility) - an open-source SEO
> platform for keyword research, backlink analysis, and Google rank tracking. This repository
> contains the command-line interface for the bisibility REST API.
>
> [Docs](https://bisibility.com/docs) ·
> [API reference](https://bisibility.com/docs/api/overview) ·
> [Roadmap](https://bisibility.com/roadmap)
>
> **Status:** Developer preview.

Command-line access to Bisibility projects, keywords, rank checks, analytics, alerts, and
administration.

## Install

Install the published package:

```sh
npm install -g @bisibility/cli
```

Check for an update without changing the installation, or upgrade through the detected global
package manager:

```sh
bisibility upgrade --check
bisibility upgrade
```

The CLI checks npm for a newer stable release at most once per day while an interactive command is
running. A cached notification is printed to stderr after successful command output. Checks are
suppressed for JSON output, help, version output, CI, and non-interactive sessions. Set
`BISIBILITY_NO_UPDATE_CHECK=1` or the conventional `NO_UPDATE_NOTIFIER=1` to disable them. The
upgrade command supports npm, pnpm, and Bun; when the installation method cannot be identified, it
prints manual commands without changing the installation. Yarn Classic installations also use this
manual fallback to avoid creating a second global installation with another package manager.

To work on the CLI from source:

```sh
git clone https://github.com/CorgiCorner/bisibility-cli.git
cd bisibility-cli
npm install
npm run check
npm link
```

## Quickstart

Sign in, select a project, and run the first keyword workflow:

```sh
bisibility auth login
bisibility projects list
bisibility projects use example.com

bisibility keywords add "rank tracker api" \
  --device desktop \
  --country "United States" \
  --target-url https://example.com/rank-tracker \
  --tag api

bisibility keywords list --limit 50
```

`projects use` accepts an exact project name, domain, or public project ID. Once selected, the
project becomes the default for commands that need one. Pass `--project <project-id>` to override
it for a single command.

Run `bisibility --help` for the complete command list and
`bisibility <command> --help` for command-specific options.

## Authentication and configuration

The CLI checks credentials in this order:

1. `BISIBILITY_API_KEY`
2. the config file

The API base URL defaults to `https://eu.bisibility.com/api/v1`.

For Bisibility Cloud, use OAuth Authorization Code with PKCE:

```sh
bisibility auth login
bisibility auth status
bisibility auth logout
```

Login opens the browser and creates a personal access token. By default, the token is named
`CLI on <hostname>` and expires after 90 days. Use `--scope read|write|admin`, `--name`, and
`--expires 30|90|365|never` to change those defaults.

`auth logout` removes the credential from the local config without revoking it. Use
`bisibility auth logout --revoke` when you also want to invalidate the active personal access
token on the server. Credentials supplied through `--api-key` or `BISIBILITY_API_KEY` must be
removed from the command or environment explicitly.

On a headless machine, create a PAT at
[bisibility.com/app/account/security](https://bisibility.com/app/account/security), then store it:

```sh
bisibility config set apiKey bsb_pat_live_...
bisibility config set baseUrl https://eu.bisibility.com/api/v1
bisibility config get
```

Environment variables take precedence over stored values:

```sh
export BISIBILITY_API_KEY=bsb_key_live_...
export BISIBILITY_BASE_URL=https://eu.bisibility.com/api/v1
```

## Self-hosted authentication

Install the published CLI and configure both URLs before signing in:

```sh
npm install -g @bisibility/cli

bisibility config set baseUrl https://rank.example.com/api/v1
bisibility config set cloudUrl https://rank.example.com
bisibility auth login
bisibility auth status
bisibility projects list
bisibility projects use example.com
```

`cloudUrl` is the Bisibility app origin that serves the browser authorization flow. `baseUrl` is
the REST API root and includes `/api/v1`; do not append that path to `cloudUrl`. During login, the
browser returns to a temporary loopback listener on the machine running the CLI. If that machine
cannot open a browser automatically, open the authorization URL printed by the CLI manually in a
browser on that same machine. For truly headless machines, use the environment-variable flow below.

For headless automation, provide a personal or project credential directly and set both self-host
URLs in the environment:

```sh
export BISIBILITY_API_KEY=bsb_pat_live_...
export BISIBILITY_BASE_URL=https://rank.example.com/api/v1
export BISIBILITY_CLOUD_URL=https://rank.example.com

bisibility auth status
bisibility projects use example.com
```

Project selection follows this order:

1. `--project <id>` or `-p <id>`
2. `BISIBILITY_PROJECT_ID`
3. the nearest `.bisibility/project.json` directory link
4. the global `projectId` in the config file
5. automatic inference when the credential can access exactly one project

Link a repository to a project when you want a directory-specific default:

```sh
cd ~/src/example.com
bisibility link example.com
bisibility projects current
bisibility unlink
```

`bisibility link` writes a non-secret `.bisibility/project.json` file and adds its directory to
`.gitignore`.

The default config path is `~/.config/bisibility/config.json`. Use `--config <path>` or
`BISIBILITY_CONFIG` to select another file. Credentials are stored as plaintext JSON. On POSIX
systems, the CLI protects the default directory with mode `0700` and the file with mode `0600`.
Prefer environment variables in managed CI environments.

## Public IDs

Resource IDs use typed public IDs: a lowercase resource prefix, an underscore, and a 24-character
lowercase alphanumeric suffix. For example:

- project: `prj_a1b2c3d4e5f6g7h8j9k0m2n3`
- keyword: `kw_b2c3d4e5f6g7h8j9k0m2n3p4`

The CLI rejects malformed resource IDs, mixed-case values, and IDs with the wrong resource prefix
before sending a request. Commands document ID arguments as `<project-id>`, `<keyword-id>`, and
similar placeholders so examples stay readable.

Locations are different: use a `location_key` returned by `bisibility locations search`. Location
resource IDs are not supported. An unqualified key selects its default language, while an
`@language` suffix selects another supported pair. For example, `ES` is the Spain market with its
default language (Spanish), and `ES@en` selects English results for Spain.

## Common workflows

The examples below target CLI `0.18.0` and assume a default project selected with
`bisibility projects use`.

### Keywords and rank checks

Set `KEYWORD_ID` and `CHECK_ID` to IDs returned by the preceding list and check commands.

```sh
bisibility keywords add "rank tracker" "seo monitor" --location-key ES@en
bisibility keywords list --all --json
bisibility keywords research "rank tracker" --estimate --max-cost 6
bisibility keywords metrics --file keywords.txt --json
bisibility keywords weak-spots --file keywords.txt --estimate
bisibility keywords weak-spots --keywords "rank tracker,seo monitor" --max-cost 5

bisibility keywords get "$KEYWORD_ID"
bisibility keywords update "$KEYWORD_ID" --frequency weekly
bisibility check "$KEYWORD_ID"
bisibility check get "$CHECK_ID"
```

`keywords weak-spots` shows which sites in Google's top 10 have a low DataForSEO domain rank, for up
to 100 keywords. It needs a DataForSEO connection and is paid; `--estimate` is free and
`--max-cost 0` works only when every keyword was checked in the last 7 days. `not checked` means there
is no stored check, and an unknown rank is never counted as weak.

Use `keywords add --file <path>` for one keyword per line, or `--file -` for stdin. Blank lines
and lines beginning with `#` are ignored.

Research and uncached metrics can spend the project's DataForSEO budget. Use `--estimate` before
paid lookups and `--max-cost <cents>` as a best-effort request guard. A research `--estimate` run
is a cost-only dry run. Human output summarizes the estimated costs; `--json` preserves the
API envelope.

### Backlinks

```sh
bisibility backlinks analyze example.com --estimate
bisibility backlinks analyze example.com --limit 100 --max-cost 8
bisibility backlinks analyze example.com --view domains --csv
bisibility backlinks more example.com --snapshot-ref "$SNAPSHOT_REF" --limit 100 --json
```

`--estimate` is a free dry run that prints cost facts only: the normalized target, the provider,
whether an unexpired snapshot exists, and the estimated cost. It carries no summary, history, or
rows, so `--view` and `--csv` do not apply to it.
Use the returned estimate to choose a whole-cent cap that covers the fractional-cent charge.
A paid snapshot is cached for 24 hours, and filtering or grouping the rows you already paid for
is free.

Set `SNAPSHOT_REF` to the opaque `snapshot_ref` from the latest successful `analyze` or
`more` output. Human output prints `snapshot_ref`; JSON output exposes it at
`data.snapshot_ref`. Pass it unchanged with `--snapshot-ref` when loading more rows, using
the same target and scope flags (`--page` and `--no-subdomains`). Each successful `more`
response returns a replacement reference for the next call. Estimates do not return a reference.
If the reference is missing or stale, the server returns `409 snapshot_expired` before paid
I/O. Run `analyze` again to obtain a current reference, then retry `more` with that value.

### Domain Overview

Domain Overview exposes domain-wide organic visibility, index history, ranked keywords, and top
pages. Pass the provider's numeric location code and language code explicitly so automation does
not silently change markets:

```sh
bisibility domain-overview analyze example.com \
  --location-code 2840 \
  --language-code en \
  --estimate

bisibility domain-overview analyze example.com \
  --location-code 2840 \
  --language-code en \
  --max-cost 6

bisibility domain-overview history example.com \
  --location-code 2840 \
  --language-code en \
  --max-cost 12 \
  --csv
```

Every Domain Overview operation runs a free estimate first. A positive estimate stops unless an
explicit `--max-cost` cap authorizes the follow-up request. A zero estimate is followed by a
cache-only request capped at zero, so cache drift cannot turn a free command into an uncapped paid
lookup. `--json` returns the SDK data object unchanged; history, keywords, and pages also support
row-oriented CSV output.

`--async` does not select the server execution mode. A deployment can return a finished
`check_` result or a queued `rcr_` run. The CLI prints the queued run ID and status. Follow
the run through the REST rank-history endpoint until it reaches a terminal state. An `rcr_` run
ID cannot be passed to `check get`, which accepts a finished `check_` ID.

### Locations, analytics, and signals

```sh
bisibility locations search "warsaw" --country PL --limit 10 --json
bisibility analytics traffic-snapshots --start-date 2026-07-01 --end-date 2026-07-07
bisibility analytics ai-search --dimension page --period 28
bisibility analytics sync --idempotency-key sync-2026-07-07
bisibility signals create --source deploy --type deploy.completed --severity info
bisibility signals list --source deploy --all
```

`--country` and `--location` both set the market country; `--location` takes precedence. Use
`--city` for city-level targeting or `--location-key` for a canonical market key. The CLI passes
qualified keys such as `ES@en` directly to the API; no separate language flag is needed.

`analytics ai-search` reads finalized AI Search clicks and impressions from Search Console. For Web
Search they are already part of the Web Search totals, so do not add the two together.

Signal payloads must be JSON objects no larger than 8KB after serialization. Writable signal
sources are `api`, `cms`, and `deploy`.

### Projects and automation

```sh
bisibility projects create --name "Example" --domain example.com --use
bisibility projects measurement-policy
bisibility projects measurement-policy --manual-ttl-ms 3600000 --yes
bisibility projects defaults "$PROJECT_ID" --location-key ES@en --frequency daily
bisibility export --format json --output dump.json
```

Set `PROJECT_ID` to an ID returned by `bisibility projects list`; `projects defaults` takes the
project ID positionally.

`bisibility export` writes a reporting export (schema v1), not a Cloud migration package.
Cloud import requires a supported migration schema; obtain the package from the application
migration flow and check it with `bisibility cloud compat`. Migration tokens can also come from
`BISIBILITY_MIGRATION_TOKEN`. CLI `0.18.0` accepts migration schemas v5, v6 and v7 through
the SDK compatibility verifier.

The CLI preserves notification preference fields in Cloud migration packages. The published
SDK 0.18.0 validator still rejects `check_notification_setting`, `check_notification_top_n`,
`check_notification_position_move`, and `provider_incident_in_app` in those packages; importing
them requires an SDK with the updated Cloud import contract.

Project defaults use the same market aliases as keyword commands: an unqualified key selects the
default language and an `@language` suffix selects another supported country-language pair.

The schedule options (`--frequency`, `--cron-expression`, `--jitter-minutes`, `--timezone`) are
replaced as a whole. `--serp-depth` accepts 10, 20, 50 or 100 and keeps the stored depth when omitted.

### Schedules

Schedules cover rank tracking, AI prompts, Local monitors, and data syncs. IDs start with
`sch_`, `ais_`, `lmn_`, or `dsy_`. Set `SCHEDULE_ID` and `KEYWORD_ID` to IDs returned by
`schedules list` and `keywords list`.

```sh
bisibility schedules list --kind rank
bisibility schedules show "$SCHEDULE_ID" --json
bisibility schedules create --kind rank --name "Weekly" --frequency weekly
bisibility schedules update "$SCHEDULE_ID" --frequency daily --dry-run
bisibility schedules pause "$SCHEDULE_ID"
bisibility schedules move "$KEYWORD_ID" --to "$SCHEDULE_ID"
bisibility schedules move "$KEYWORD_ID" --to manual
```

`create`, `update`, `resume`, and `move` preview the change first. When it raises recurring
cost, the command prints the monthly cost before and after and asks for confirmation. Without
an interactive terminal it stops unless you pass `--yes`. `--dry-run` prints the preview and
changes nothing. `--json` prints the API resource unchanged.

The API cannot restore an archived schedule yet. `schedules restore` says so and changes
nothing; restore archived schedules in the Bisibility app.

### Providers

```sh
bisibility providers connect dataforseo --login "$DFS_LOGIN" --secret "$DFS_PASSWORD"
bisibility providers connect serpapi --provider-api-key "$SERPAPI_KEY"
bisibility providers test plausible
```

`--priority` accepts values from 0 through 1000, with `0` promoting a provider. The legacy
`--primary` flag also remains supported.
Omitting `--priority` keeps a reconnected provider's place and appends a new one.
A new SERP connection starts disabled unless no other SERP connection is enabled.

For Plausible, `--login` is the site domain configured in Plausible (its `site_id`, such as
`example.com`) and defaults to the project domain when omitted; `--provider-api-key` is the
Plausible Stats API token. Use `--endpoint` only for a self-hosted instance.

### Notification preferences

```sh
bisibility notifications prefs --project "$PROJECT_ID"
bisibility notifications prefs set --project "$PROJECT_ID" \
  --check-notification-setting important --check-notification-top-n 10 \
  --check-notification-position-move 5 --provider-incident-in-app true
```

`--check-notification-setting` accepts `all`, `important`, or `none`. Both threshold flags
accept integers from 1 through 100. Omitted flags leave preferences unchanged. Reads show
the check summary policy, thresholds, and provider incident preference.

`--check-in-app <true|false>` remains accepted for one release, prints a deprecation notice,
and sends the deprecated `check_in_app` field so the API can return its warning. The API
ignores that field on writes; use `--check-notification-setting`. Update warnings print to
stderr and remain in `--json` output.

Check details show result completeness as `result`, evidence status as `evidence`, and returned
organic depth as `depth`; check lists include the same values. Missing or unknown values display
as `-`. JSON keeps the complete response, including `comparison_allowed`, evidence projections,
run projections, and rank-history report fields. Partial or unresolved evidence does not establish
a full-depth no-match, and retained projections do not replay historical rank comparisons.

## Command groups

| Group | Purpose |
| --- | --- |
| `auth`, `config`, `link`, `unlink` | Authentication and local project selection |
| `projects`, `keywords`, `check`, `schedules` | Core rank-tracking workflows |
| `backlinks`, `domain-overview`, `analytics`, `signals` | Research, traffic analytics, and events |
| `cost`, `locations` | Public cost estimates and location discovery |
| `alerts`, `sitemaps` | Alert rules, triggered alerts, and sitemap monitoring |
| `providers`, `competitors`, `views` | Data providers and project configuration |
| `team`, `notifications` | Collaboration and notification preferences |
| `api-keys`, `me`, `tokens` | API keys, personal tokens, and migration tokens |
| `export`, `cloud` | Rank-history export and cloud migration |
| `capabilities`, `openapi`, `llms-txt` | Machine-readable API discovery |

Administrative commands require a credential with the matching scope. The create commands for API
keys, personal tokens, and migration tokens print raw credentials once. Store them securely.

## Global options

```text
--api-key <key>          API key, defaults to BISIBILITY_API_KEY or config
--base-url <url>         API v1 base URL, defaults to BISIBILITY_BASE_URL or config
--cloud-url <url>        Cloud host, defaults to BISIBILITY_CLOUD_URL or config
--project <id>, -p <id>  Project ID; flag > env > local link > global config
--config <path>, -c      Config file path
--json                   Print JSON where supported
--help, -h               Show command help
--version, -v            Show the CLI version
```

## Development

```sh
npm install
npm run check
```

## License

Licensed under the Apache License, Version 2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).

### Retained SEO reports

`bisibility export rank-history --report-version 2 --json --all --project <id>` preserves the frozen report quality and scope while following every cursor. Changed metadata or repeated cursors stop the export instead of silently merging unrelated pages.

`bisibility runs list --all --json --project <id>` and `bisibility runs get <run-id> --project <id>` read retained execution outcomes even when no ranking observation exists. `bisibility local history|results|listings|point-history|export` reads stored Local monitor evidence; use `bisibility local --help` for identifiers and selection options. These commands never launch scans or change schedules.

Project default changes can be reviewed explicitly: `bisibility projects defaults <id> --preview <draft flags>` returns the signed draft, and `--review-json <json> <same draft flags>` submits the user-confirmed review. Previews require advertised server support so old servers cannot mistake them for writes.
