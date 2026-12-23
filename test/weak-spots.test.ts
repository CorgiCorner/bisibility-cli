import { afterEach, describe, expect, it, vi } from "vitest";
import { runCli } from "../src/index.js";

const PROJECT = "prj_a00000000000000000000000";
const CONNECTION = "conn_a00000000000000000000000";
const BASE = `/api/v1/projects/${PROJECT}`;

type Recorded = { method: string; path: string; query: Record<string, string>; body: unknown };

function transport(...replies: { status?: number; body: unknown }[]) {
  const requests: Recorded[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      expect(url.origin).toBe("https://example.com");
      if (url.pathname.endsWith("/capabilities")) {
        return Response.json({ data: [], apiVersions: ["v1"] });
      }
      requests.push({
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
        method: init?.method ?? "GET",
        path: url.pathname,
        query: Object.fromEntries(url.searchParams),
      });
      const reply = replies.shift();
      if (!reply) throw new Error(`Unexpected request ${url.pathname}`);
      const status = reply.status ?? 200;
      return new Response(JSON.stringify(reply.body), {
        headers: {
          "content-type": status >= 400 ? "application/problem+json" : "application/json",
        },
        status,
      });
    }),
  );
  return requests;
}

function run(argv: string[], extra: Record<string, unknown> = {}) {
  return runCli(argv, {
    env: {
      BISIBILITY_API_KEY: "bsb_key_test_weak_spots_transport",
      BISIBILITY_BASE_URL: "https://example.com/api/v1",
      BISIBILITY_PROJECT_ID: PROJECT,
    },
    readFile: vi.fn().mockRejectedValue(Object.assign(new Error("Not found"), { code: "ENOENT" })),
    ...extra,
  });
}

afterEach(() => vi.unstubAllGlobals());

const site = (position: number, domain: string | null, rank: number | null, own = false) => ({
  domain,
  domain_rank: rank,
  own,
  position,
  title: null,
  url: null,
});

const checked = {
  cached_count: 0,
  checked_count: 1,
  cost_cents: 0.42,
  failed_count: 1,
  provider: "dataforseo",
  ranks_unavailable: true,
  rows: [
    {
      keyword: "rank tracker",
      serp_strength: {
        checked_at: "2026-12-21T12:00:00.000Z",
        results: [
          site(1, "strong.example.com", 640),
          site(2, "weak.example.org", 0),
          site(3, "own.example.com", 12, true),
          site(4, null, null),
          site(5, "edge.example.com", 100),
        ],
      },
      weak_spots: { count: 1, first_position: 2, threshold: 100, unknown_count: 1 },
    },
    { keyword: "seo monitor", serp_strength: null, weak_spots: null },
  ],
};

describe("keywords weak-spots", () => {
  it("shows weak sites, unknown ranks, unchecked keywords and the charge", async () => {
    const requests = transport({ body: checked });
    const result = await run([
      "keywords",
      "weak-spots",
      "--keywords",
      "rank tracker, seo monitor,Rank Tracker",
      "--location-key",
      "ES@en",
      "--connection",
      CONNECTION,
      "--fresh",
      "--max-cost",
      "5",
    ]);

    expect(result.exitCode).toBe(0);
    expect(requests).toEqual([
      {
        body: {
          connection_id: CONNECTION,
          estimate_only: false,
          fresh: true,
          keywords: ["rank tracker", "seo monitor"],
          location_key: "ES@en",
          max_cost_cents: 5,
        },
        method: "POST",
        path: `${BASE}/keyword-weak-spots`,
        query: {},
      },
    ]);
    const lines = result.stdout.split("\n");
    expect(lines.find((line) => line.startsWith("rank tracker"))).toMatch(
      /1 \(1 unknown\) +#2 weak\.example\.org \(0\) +2026-12-21/,
    );
    expect(result.stdout).not.toContain("own.example.com");
    expect(result.stdout).not.toContain("edge.example.com");
    expect(lines.find((line) => line.startsWith("seo monitor"))).toContain("not checked");
    expect(result.stdout).toContain(
      "Some keywords could not be checked. Some domain ranks could not be read. Run the command again without --fresh to request only what is missing.",
    );
    expect(result.stdout).toContain("Some domain ranks could not be read");
    expect(result.stderr).toBe(
      "Paid check: DataForSEO cost $0.0042 (results stored for 7 days).\n",
    );
  });

  it("prints a free estimate without a charge notice", async () => {
    const requests = transport({
      body: {
        ...checked,
        checked_count: 0,
        checked_count_estimate: 2,
        cost_cents: 0,
        estimate: true,
        estimated_cost_cents: 0.84,
        failed_count: 0,
        rows: [],
      },
    });
    const result = await run(["keywords", "weak-spots", "--keywords", "a,b", "--estimate"]);

    expect(requests[0]?.body).toEqual({ estimate_only: true, fresh: false, keywords: ["a", "b"] });
    expect(result.stdout).toMatch(/to check +2/);
    expect(result.stdout).toMatch(/maximum cost cents +0\.84/);
    expect(result.stderr).toBe("");
  });

  it("counts characters, not UTF-16 units", async () => {
    const requests = transport({ body: { ...checked, cost_cents: 0 } });
    const keyword = `${"a".repeat(79)}\u{1F50D}`;
    expect((await run(["keywords", "weak-spots", "--keywords", keyword])).exitCode).toBe(0);
    expect(requests[0]?.body).toMatchObject({ keywords: [keyword] });
  });

  it("sends a zero cost cap and keeps null results in JSON", async () => {
    const stored = { ...checked, cached_count: 1, checked_count: 0, cost_cents: 0 };
    const requests = transport({ body: stored });
    const result = await run([
      "keywords",
      "weak-spots",
      "--keywords",
      "a",
      "--max-cost",
      "0",
      "--json",
    ]);

    expect(requests[0]?.body).toMatchObject({ max_cost_cents: 0 });
    expect(JSON.parse(result.stdout)).toEqual(stored);
    expect(result.stderr).toBe("");
  });

  it("rejects invalid input before a request", async () => {
    const requests = transport();
    const many = Array.from({ length: 101 }, (_, index) => `keyword ${index}`).join(",");
    for (const [flags, message] of [
      [["--keywords", many], "at most 100 keywords"],
      [["--keywords", "a".repeat(81)], "at most 80 characters"],
      [["--keywords", "a", "--max-cost=-1"], "--max-cost must be a whole number"],
      [["--keywords", "a", "--max-cost", "1.5"], "--max-cost must be a whole number"],
      [["--keywords", "a", "--dry-run"], "Use --estimate for a free estimate"],
      [["--keywords", "a", "--preview"], "Use --estimate for a free estimate"],
      [["--keywords", "a", "--offline"], "Use --estimate for a free estimate"],
      [["--keywords", "a", "--location-key", ""], "--location-key cannot be empty"],
      [["rank tracker"], "Pass keywords with --keywords or --file"],
      [[], "Pass keywords with --keywords or --file"],
    ] as const) {
      const result = await run(["keywords", "weak-spots", ...flags]);
      expect(result.exitCode).not.toBe(0);
      expect(result.stderr).toContain(message);
    }
    expect(requests).toEqual([]);
  });

  it("waits minutes and explains a lost response of a paid check only", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    try {
      const requests = transport();
      const paid = await run(["keywords", "weak-spots", "--keywords", "a", "--fresh"]);
      expect(paid.exitCode).toBe(1);
      expect(paid.stderr).toContain("may have been charged");
      expect(paid.stderr).toContain("run the command again without --fresh");
      expect(requests).toHaveLength(1);
      expect(timeout.mock.calls.at(-1)).toEqual([300_000]);

      transport();
      const estimate = await run(["keywords", "weak-spots", "--keywords", "a", "--estimate"]);
      expect(estimate.exitCode).toBe(1);
      expect(estimate.stderr).not.toContain("charged");
    } finally {
      timeout.mockRestore();
    }
  });
});

describe("analytics ai-search", () => {
  const page = {
    coverage: { data_through: "2026-12-18", fully_covered: false, history_floor: "2026-05-18" },
    dimension: "page",
    end_date: "2026-12-18",
    property: "sc-domain:example.com",
    result: { next_offset: 50, row_cap: 50, rows_returned: 1 },
    rows: [{ clicks: 0, ctr: null, impressions: 0, key: "https://example.com/" }],
    search_type: "web",
    source: "stored",
    start_date: "2026-11-21",
    totals: { clicks: 3, ctr: 0.1, impressions: 30 },
  };

  it("reads a page with filters and prints totals and the next offset", async () => {
    const requests = transport({ body: page });
    const result = await run([
      "analytics",
      "ai-search",
      "--dimension",
      "page",
      "--search-type",
      "webMultimodal",
      "--property",
      "sc-domain:example.com",
      "--start-date",
      "2026-11-21",
      "--end-date",
      "2026-12-18",
      "--limit",
      "50",
      "--offset",
      "100",
    ]);

    expect(result.exitCode).toBe(0);
    expect(requests[0]).toMatchObject({
      method: "GET",
      path: `${BASE}/analytics/ai-search`,
      query: {
        dimension: "page",
        end_date: "2026-12-18",
        limit: "50",
        offset: "100",
        property: "sc-domain:example.com",
        search_type: "webMultimodal",
        start_date: "2026-11-21",
      },
    });
    expect(result.stdout).toMatch(/https:\/\/example\.com\/ +0 +0 +-/);
    expect(result.stdout).toMatch(/total CTR +10\.00%/);
    expect(result.stdout).toMatch(/complete period +no/);
    expect(result.stdout).toMatch(/next offset +50/);
  });

  it("uses the API's default period and preserves JSON", async () => {
    const requests = transport({ body: page });
    const result = await run(["analytics", "ai-search", "--json"]);
    expect(requests[0]?.query).toEqual({ limit: "50", offset: "0" });
    expect(JSON.parse(result.stdout)).toEqual(page);
  });

  it("rejects invalid filters before a request", async () => {
    const requests = transport();
    for (const [flags, message] of [
      [["--dimension", "query"], "--dimension must be one of"],
      [["--search-type", "image"], "--search-type must be one of"],
      [["--period", "30"], "--period must be one of"],
      [["--start-date", "2026-11-21"], "Pass both --start-date and --end-date"],
      [["--period", "7", "--start-date", "2026-11-21", "--end-date", "2026-11-22"], "not both"],
      [["--limit", "201"], "--limit must not exceed 200"],
      [["--offset=-1"], "--offset must be an integer from 0"],
      [["--offset", "10001"], "--offset must be an integer from 0"],
      [["--property", "a".repeat(301)], "1 to 300 characters"],
      [["--property="], "1 to 300 characters"],
    ] as const) {
      const result = await run(["analytics", "ai-search", ...flags]);
      expect(result.stderr).toContain(message);
    }
    expect(requests).toEqual([]);
  });
});

describe("projects measurement-policy", () => {
  const policy = {
    cadence_grace_ms: 60000,
    manual_ttl_ms: null,
    policy_epoch: "9007199254740993",
    project_id: PROJECT,
    project_writable: true,
    state: "ready",
  };
  const saved = {
    changed: true,
    policy_epoch: "9007199254740994",
    project_id: PROJECT,
    repreview_required: true,
    state: "ready",
  };
  const path = `${BASE}/measurement-policy`;

  it("prints the policy without changing it", async () => {
    const requests = transport({ body: policy });
    const result = await run(["projects", "measurement-policy", PROJECT]);
    expect(requests.map(({ method, path: requested }) => [method, requested])).toEqual([
      ["GET", path],
    ]);
    expect(result.stdout).toMatch(/manual ttl ms +unset/);
    expect(result.stdout).toMatch(/policy epoch +9007199254740993/);
  });

  it("changes only the passed window and sends the epoch it read", async () => {
    const requests = transport({ body: policy }, { body: saved });
    const confirm = vi.fn().mockResolvedValue(true);
    const result = await run(["projects", "measurement-policy", "--manual-ttl-ms", "3600000"], {
      confirm,
    });
    expect(result.exitCode).toBe(0);
    expect(confirm).toHaveBeenCalledOnce();
    expect(result.stderr).toContain("Current measurement policy");
    expect(requests[1]).toMatchObject({
      body: {
        cadence_grace_ms: 60000,
        confirmed: true,
        expected_policy_epoch: "9007199254740993",
        manual_ttl_ms: 3600000,
      },
      method: "PUT",
      path,
    });
  });

  it("clears a window with unset and skips the question with --yes", async () => {
    const requests = transport({ body: policy }, { body: saved });
    const result = await run([
      "projects",
      "measurement-policy",
      "--cadence-grace-ms",
      "unset",
      "--yes",
      "--json",
    ]);
    expect(requests[1]?.body).toMatchObject({ cadence_grace_ms: null, manual_ttl_ms: null });
    expect(JSON.parse(result.stdout)).toEqual(saved);
  });

  it("saves nothing without confirmation, without an epoch or with an invalid window", async () => {
    const declined = transport({ body: policy });
    const change = ["projects", "measurement-policy", "--manual-ttl-ms", "1"];
    expect((await run(change, { confirm: async () => false })).stderr).toContain("cancelled");
    expect(declined).toHaveLength(1);

    const unanswered = transport({ body: policy });
    expect((await run(change, { confirm: async () => undefined })).stderr).toContain(
      `for project ${PROJECT} with --expected-policy-epoch 9007199254740993 --yes`,
    );
    expect(unanswered).toHaveLength(1);

    const unavailable = transport({
      body: { ...policy, policy_epoch: null, state: "authority_unavailable" },
    });
    expect((await run([...change, "--yes"])).stderr).toContain("authority_unavailable");
    expect(unavailable).toHaveLength(1);

    const invalid = transport();
    for (const value of ["-1", "1.5", "soon"]) {
      const result = await run(["projects", "measurement-policy", `--manual-ttl-ms=${value}`]);
      expect(result.stderr).toContain("--manual-ttl-ms must be a whole number");
    }
    for (const flag of ["--dry-run", "--preview"]) {
      const result = await run([...change, "--yes", flag]);
      expect(result.exitCode).not.toBe(0);
      expect(result.stderr).toContain("Run the command without --yes to review the change first");
    }
    expect(invalid).toEqual([]);
  });

  it("saves only the reviewed epoch and rejects stray arguments", async () => {
    const change = ["projects", "measurement-policy", PROJECT, "--manual-ttl-ms", "1", "--yes"];
    const reviewed = transport({ body: policy }, { body: saved });
    await run([...change, "--expected-policy-epoch", policy.policy_epoch]);
    expect(reviewed).toHaveLength(2);

    const changed = transport({ body: policy });
    const result = await run([...change, "--expected-policy-epoch", "7"]);
    expect(result.stderr).toContain("changed since you reviewed it");
    expect(changed).toHaveLength(1);

    const stray = transport();
    expect((await run([...change, "false"])).stderr).toContain("Unexpected argument false");
    const empty = ["projects", "measurement-policy", "", "--manual-ttl-ms", "1", "--yes"];
    expect((await run(empty)).stderr).toContain("Project ID");
    expect(stray).toEqual([]);
  });

  it("reports a conflict without saving again", async () => {
    const requests = transport(
      { body: policy },
      { body: { detail: "The policy changed.", status: 409, title: "Conflict" }, status: 409 },
    );
    const result = await run(["projects", "measurement-policy", "--manual-ttl-ms", "1", "--yes"]);
    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain("The policy changed.");
    expect(requests).toHaveLength(2);
  });
});
