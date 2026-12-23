# Changelog

## Unreleased

## 0.21.0 - 2026-12-23

- Add `keywords weak-spots`: the sites with a low DataForSEO domain rank in Google's top 10, for up to 100 keywords. `--estimate` is free and `--max-cost 0` works only when every keyword has a stored check. Needs a Bisibility API version with keyword weak spots.
- Add `analytics ai-search` for finalized AI Search clicks and impressions from Search Console.
- Add `projects measurement-policy` to read and change the freshness windows of rank checks. Saving asks for confirmation or `--yes`.
- Use `@bisibility/sdk` 0.26.0.

## 0.20.0 - 2026-12-08

- `cost estimate` prints `max reads per check` and `max monthly cost usd` when a rank check may be read twice to recover an altered Google page. `monthly cost usd` still prices one read per check, so the two rows give a from/maximum range.
- Add `bisibility schedules list|show|create|update|pause|resume|archive|move`. Changes that raise recurring cost show the monthly cost before and after and ask for confirmation or `--yes`; schedule review and conflict errors are explained. `schedules restore` reports that the API cannot restore archived schedules yet.
- Use `@bisibility/sdk` 0.25.0, including schedule previews and reviewed changes, `pagespeed` provider selection, and AI Overview saved-view compatibility.

## 0.19.1 - 2026-11-01

- Every API request declares its origin with `X-Bisibility-Source: cli` for usage reporting.

## 0.19.0 - 2026-10-25

- Add check summary policy, threshold, and provider incident notification flags; deprecate `--check-in-app` and display API update warnings.
- Show rank check result completeness, evidence status, and returned depth while preserving new evidence fields in JSON output.
- Clarify that new SERP connections start disabled unless no other SERP connection is enabled.
- Use `@bisibility/sdk` 0.22.0 for current API contracts and cloud-import compatibility.

## 0.18.0 - 2026-10-20

- Use `@bisibility/sdk` 0.18.0 and align the version with the 0.18 release of the Bisibility SDKs, CLI and MCP server.

## [0.17.1] - 2026-10-16

- Add `backlinks more --snapshot-ref` and show the latest `snapshot_ref` in analyze and more output for chained calls.

## 0.17.0 - 2026-10-14

- Add capability-checked project defaults previews and explicit signed review commands; previews leave settings unchanged.

- Add versioned rank-history reports and complete cursor reads with preserved quality, scope, and original timestamps.
- Add retained run outcomes and Local monitor history, results, point listings, and exports without starting paid checks.

## [0.16.0] - 2026-10-10

- `--max-cost` now reaches suggest-ranked and rank-check requests, and `--fresh=false` no longer requests a fresh, potentially paid fetch.
- `suggest-ranked --all --limit N` returns every result, `me tokens revoke current` accepts the `current` alias, and human/CSV output keeps ranking completeness and warns when backlinks history is unavailable.

## [0.8.0] - 2026-10-07

- Support project SERP depth settings and provider priority `0`.
- Show cost-only estimates and queued rank-check IDs; accept Cloud migration schemas v6/v7 through the SDK.
- Clarify provider credentials and workflow guidance, and include NOTICE in npm packages.

## [0.7.0] - 2026-08-14

- Added language-qualified market parity across keyword and location output, canonical market
  input documentation, and CSV exports with new market columns appended after existing columns.

## [0.6.0] - 2026-08-13

- Added estimate-first Domain Overview analysis, history, ranked-keyword, and top-page commands
  with explicit provider-spend caps plus human, JSON, and row-oriented CSV output.

## [0.5.1] - 2026-08-10

- Fixed `auth status` so it uses configured credentials when listing projects.

## [0.5.0] - 2026-08-10

- Preserved `providers primary` and `providers connect --primary` compatibility: a true primary
  value promotes priority `0`, while `--off` remains a legacy no-op.
- Cost estimation remains anonymous even when a CLI credential is configured.

## [0.4.4] - 2026-08-08

- Updated public ID documentation and validation errors to describe the current typed ID format,
  while preserving strict resource-prefix and suffix validation.

## [0.4.3] - 2026-08-04

- Fixed Cloud API URL normalization to handle long trailing-slash inputs without regular
  expression backtracking.
- Updated the SDK dependency and public development dependency resolution to fix the
  high-severity `brace-expansion` denial-of-service advisory.

## [0.4.2] - 2026-08-02

- Fixed `auth login` to exchange OAuth access tokens for stored API credentials, explain
  post-authorization token failures, and finish the browser response before closing the callback
  server.
- Improved invalid-credential errors with source-specific recovery steps for `--api-key`,
  `BISIBILITY_API_KEY`, and the config file.

## [0.4.1] - 2026-08-02

- Improved authentication errors to distinguish missing and invalid credentials, identify the
  invalid credential source, and provide an actionable login command.

## [0.4.0] - 2026-08-02

- Added daily interactive update notifications plus `bisibility upgrade` and
  `bisibility upgrade --check`, with manager-aware updates for npm, pnpm, and Bun and manual
  fallback instructions for Yarn Classic or unrecognized installations.

## [0.3.0] - 2026-08-02

- Added `saved list`, `saved add`, and `saved delete` commands for managing keyword ideas without
  starting rank tracking.

## [0.2.1] - 2026-07-30

- Improved package metadata to describe the CLI's rank-check and ranking-history commands.

## [0.2.0] - 2026-07-29

- Breaking: require public ID v3 prefixes and `bsb_key_*` or `bsb_pat_live_` credentials.
  Public ID v2 values and legacy `bsk_*` or `bsp_*` credentials are no longer accepted.

## [0.1.2] - 2026-07-29

- Managed Cloud API requests now use the direct EU endpoint, preventing OAuth login from failing
  after browser authorization when authenticated requests reject cross-origin redirects.

## [0.1.1] - 2026-07-29

- Browser login now prints progress and the exact authorization URL immediately, keeps the
  callback listener active when automatic browser opening fails, and confirms successful login.
- `auth logout` now removes local credentials only; pass `--revoke` to revoke the remote token too.
- Self-host authentication documentation now covers both service URLs, loopback callbacks, and
  headless API credentials.

## [0.1.0] - 2026-07-28

- Initial release.
