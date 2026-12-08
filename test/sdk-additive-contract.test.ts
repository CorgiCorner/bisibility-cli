import type {
  KeywordSavedViewDefinitionV2,
  Provider,
  ProviderId,
  RankCheck,
  SavedView,
} from "@bisibility/sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseProviderId } from "../src/commands/checks.js";
import { runCli } from "../src/index.js";

const PROJECT = "prj_a00000000000000000000000";
const KEYWORD = "kw_a00000000000000000000000";
const PROVIDERS = [
  "dataforseo",
  "ga4",
  "gsc",
  "pagespeed",
  "plausible",
  "serpapi",
] as const satisfies readonly ProviderId[];

function transport(response: unknown) {
  const requests: { url: URL; method: string; body: unknown }[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    expect(url.origin).toBe("https://example.com");
    if (url.pathname.endsWith("/capabilities")) {
      return Response.json({ data: [], apiVersions: ["v1"] });
    }
    requests.push({
      url,
      method: init?.method ?? "GET",
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    return Response.json(response);
  });
  vi.stubGlobal("fetch", fetch);
  return {
    requests,
    deps: {
      env: {
        BISIBILITY_API_KEY: "bsb_key_test_additive_contract",
        BISIBILITY_BASE_URL: "https://example.com/api/v1",
      },
      readFile: vi
        .fn()
        .mockRejectedValue(Object.assign(new Error("Not found"), { code: "ENOENT" })),
    },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("published SDK additive contracts", () => {
  it.each(PROVIDERS)("accepts the %s provider ID", (provider) => {
    expect(parseProviderId(provider)).toBe(provider);
  });

  it("rejects unknown provider IDs", () => {
    expect(() => parseProviderId("unknown")).toThrow(
      `--provider-id must be one of ${PROVIDERS.join(", ")}.`,
    );
  });

  it.each([false, true])(
    "forwards and displays PageSpeed in rank checks (JSON: %s)",
    async (json) => {
      const check = {
        attempts: null,
        checked_at: "2026-11-11T12:00:00.000Z",
        cost_cents: null,
        error: null,
        id: "check_a00000000000000000000000",
        keyword_id: KEYWORD,
        provider: "pagespeed",
        status: "completed",
        position: null,
        previous_position: null,
        ranking_url: "https://example.com/",
        run_id: null,
      } satisfies RankCheck;
      const d = transport(check);
      const result = await runCli(
        ["check", KEYWORD, "--provider-id", "pagespeed", ...(json ? ["--json"] : [])],
        d.deps,
      );
      expect(result.exitCode, result.stderr).toBe(0);
      expect(d.requests).toEqual([
        {
          url: new URL(`https://example.com/api/v1/keywords/${KEYWORD}/checks`),
          method: "POST",
          body: { provider_id: "pagespeed" },
        },
      ]);
      if (json) expect(JSON.parse(result.stdout)).toEqual(check);
      else expect(result.stdout).toMatch(/provider\s+pagespeed/);
    },
  );

  it.each([false, true])("displays PageSpeed in provider lists (JSON: %s)", async (json) => {
    const provider = {
      category_id: "enrichment",
      category_title: "Enrichment",
      description: "Page performance",
      drawer: {
        activities: [],
        cost_help: "",
        credential_fields: [],
        defaults: {
          cost_per_check: 0,
          depth: "10",
          device: "desktop",
          language: "en",
          location: "United States",
          login: "",
          primary: false,
          secret: "",
        },
        env_hint: "",
        primary_toggle_label: "Set primary",
      },
      icon: "chart",
      id: "pagespeed",
      meta: [],
      name: "PageSpeed Insights",
      status: "ready",
      tint: "blue",
    } satisfies Provider;
    const response = { data: [provider], meta: { next_cursor: null } };
    const d = transport(response);
    const result = await runCli(
      ["providers", "list", "--project", PROJECT, ...(json ? ["--json"] : [])],
      d.deps,
    );
    expect(result.exitCode, result.stderr).toBe(0);
    expect(d.requests).toHaveLength(1);
    expect(d.requests[0]?.url.pathname).toBe(`/api/v1/projects/${PROJECT}/providers`);
    if (json) expect(JSON.parse(result.stdout)).toEqual(response);
    else expect(result.stdout).toContain("pagespeed");
  });

  it.each([false, true])(
    "preserves AI Overview saved-view filters (%s) and report scope",
    async (shown) => {
      const config = {
        filters: {
          ai_overview_shown: shown,
          change: "any",
          contains: "",
          intents: [],
          last_check: "any",
          position: [],
          serp: [],
          tags: [],
          topics: [],
          url_changed: false,
          vol_max: 0,
          vol_min: 0,
          wrong_url: false,
        },
        grouped: false,
        lens: { device: "all", location_id: null },
        page_size: 25,
        presentation: {
          column_order: [],
          registry_version: 1,
          sizing: {},
          version: 1,
          visibility: {},
        },
        report_scope: { as_of: null, comparison_days: 28, subject: null, view: "ai_overviews" },
        search: "",
        sort: { direction: "asc", field: "keyword" },
        surface: "keywords",
        version: 2,
      } satisfies KeywordSavedViewDefinitionV2;
      const view = {
        id: "viw_a00000000000000000000000",
        name: "AI Overviews",
        config,
        created_at: "2026-11-11T12:00:00.000Z",
        created_by_id: null,
        surface: "keywords",
      } satisfies SavedView;
      const created = transport(view);
      const result = await runCli(
        [
          "views",
          "create",
          "--project",
          PROJECT,
          "--name",
          view.name,
          "--config-json",
          JSON.stringify(config),
          "--json",
        ],
        created.deps,
      );
      expect(result.exitCode, result.stderr).toBe(0);
      expect(created.requests).toEqual([
        {
          url: new URL(`https://example.com/api/v1/projects/${PROJECT}/saved-views`),
          method: "POST",
          body: { name: view.name, config },
        },
      ]);
      expect(JSON.parse(result.stdout)).toEqual(view);

      const response = { data: [view], meta: { next_cursor: null } };
      const listed = transport(response);
      const list = await runCli(["views", "list", "--project", PROJECT, "--json"], listed.deps);
      expect(list.exitCode, list.stderr).toBe(0);
      expect(JSON.parse(list.stdout)).toEqual(response);
    },
  );
});
