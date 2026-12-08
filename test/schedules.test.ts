import { afterEach, describe, expect, it, vi } from "vitest";
import { SCHEDULE_RESTORE_UNAVAILABLE } from "../src/commands/schedules.js";
import { runCli } from "../src/index.js";

const PROJECT = "prj_a00000000000000000000000";
const RANK = "sch_a00000000000000000000000";
const RANK_TWO = "sch_b00000000000000000000000";
const AI = "ais_a00000000000000000000000";
const LOCAL = "lmn_a00000000000000000000000";
const SYNC = "dsy_a00000000000000000000000";
const KEYWORD = "kw_a00000000000000000000000";
const KEYWORD_TWO = "kw_b00000000000000000000000";
const BASE = "/api/v1";

type Reply = { status?: number; body: unknown };
type Recorded = {
  method: string;
  path: string;
  search: URLSearchParams;
  body: unknown;
  headers: Headers;
};

function schedule(overrides: Record<string, unknown> = {}) {
  return {
    id: RANK,
    kind: "rank",
    group: "tracking",
    actions: ["read"],
    name: "Daily rankings",
    state: "active",
    state_reason: null,
    last_run_at: "2026-11-17T06:00:00.000Z",
    last_run_status: "completed",
    cadence: {
      frequency: "daily",
      cron_expression: null,
      time_of_day: "06:00",
      timezone: "UTC",
      jitter_minutes: null,
    },
    target: { type: "keywords", ids: [KEYWORD] },
    settings: {},
    limits: {},
    next_run_at: "2026-11-19T06:00:00.000Z",
    monthly_cost_estimate_cents: 1200,
    target_summary: { keywords: 1 },
    ...overrides,
  };
}

function preview(overrides: Record<string, unknown> = {}) {
  return {
    cost_before_cents: 1200,
    cost_after_cents: 3600,
    requires_review: true,
    review_reasons: ["cost_increase"],
    capacity: { exceeded: false, dimensions: {} },
    expected_revision: "42",
    preview_token: "signed-preview-token",
    window_start: "2026-11-18T00:00:00.000Z",
    ...overrides,
  };
}

const noIncrease = preview({
  cost_after_cents: 1200,
  requires_review: false,
  review_reasons: [],
  preview_token: null,
});

const problem = (status: number, code: string, detail: string, extra = {}) => ({
  status,
  body: { type: "about:blank", title: "Problem", status, code, detail, ...extra },
});

function transport(route: (method: string, path: string) => Reply | undefined) {
  const requests: Recorded[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    expect(url.origin).toBe("https://example.com");
    if (url.pathname.endsWith("/capabilities")) {
      return Response.json({ data: [], apiVersions: ["v1"] });
    }
    const method = init?.method ?? "GET";
    const path = url.pathname.slice(BASE.length);
    requests.push({
      method,
      path,
      search: url.searchParams,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
      headers: new Headers(init?.headers),
    });
    const reply = route(method, path);
    if (!reply) throw new Error(`Unexpected request ${method} ${path}`);
    const status = reply.status ?? 200;
    return new Response(JSON.stringify(reply.body), {
      status,
      headers: {
        "content-type": status >= 400 ? "application/problem+json" : "application/json",
      },
    });
  });
  vi.stubGlobal("fetch", fetch);
  return { fetch, requests };
}

function deps(extra: Record<string, unknown> = {}) {
  return {
    env: {
      BISIBILITY_API_KEY: "bsb_key_test_schedule_transport",
      BISIBILITY_BASE_URL: "https://example.com/api/v1",
      BISIBILITY_PROJECT_ID: PROJECT,
    },
    readFile: vi.fn().mockRejectedValue(Object.assign(new Error("Not found"), { code: "ENOENT" })),
    ...extra,
  };
}

const schedulesPath = `/projects/${PROJECT}/schedules`;
const previewPath = `${schedulesPath}/preview`;

afterEach(() => vi.unstubAllGlobals());

describe("schedules help", () => {
  it("documents every subcommand and the missing restore operation", async () => {
    const result = await runCli(["schedules", "--help"]);

    expect(result.exitCode).toBe(0);
    for (const action of [
      "list",
      "show",
      "create",
      "update",
      "pause",
      "resume",
      "archive",
      "restore",
      "move",
    ]) {
      expect(result.stdout).toContain(`bisibility schedules ${action}`);
    }
    expect(result.stdout).toContain("no restore operation for archived schedules");
  });
});

describe("schedules list and show", () => {
  it("lists schedules with filters and renders a table with the next cursor", async () => {
    const page = {
      data: [
        schedule(),
        schedule({
          id: AI,
          kind: "ai",
          name: "AI prompts",
          monthly_cost_estimate_cents: null,
          target_summary: {},
        }),
      ],
      meta: { next_cursor: "next-page" },
    };
    const { requests } = transport((method, path) =>
      method === "GET" && path === schedulesPath ? { body: page } : undefined,
    );

    const result = await runCli(
      [
        "schedules",
        "list",
        "--kind",
        "rank",
        "--state",
        "paused",
        "--limit",
        "10",
        "--cursor",
        "c1",
      ],
      deps(),
    );

    expect(result.exitCode).toBe(0);
    expect(Object.fromEntries(requests[0]?.search ?? [])).toEqual({
      kind: "rank",
      state: "paused",
      limit: "10",
      cursor: "c1",
    });
    expect(result.stdout).toContain("Daily rankings");
    expect(result.stdout).toContain("$12.00/month");
    expect(result.stdout).toContain("1 keywords");
    expect(result.stdout).toContain("Next cursor: next-page");
  });

  it("defaults to list and prints the API page unchanged with --json", async () => {
    const page = { data: [schedule()], meta: { next_cursor: null } };
    const { requests } = transport(() => ({ body: page }));

    const result = await runCli(["schedules", "--json"], deps());

    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual(page);
    expect([...(requests[0]?.search ?? [])]).toEqual([]);
  });

  it("shows one schedule as a summary or as the API resource", async () => {
    const resource = schedule();
    transport((method, path) =>
      method === "GET" && path === `${schedulesPath}/${RANK}` ? { body: resource } : undefined,
    );

    const human = await runCli(["schedules", "show", RANK], deps());
    const json = await runCli(["schedules", "show", RANK, "--json"], deps());

    expect(human.exitCode).toBe(0);
    expect(human.stdout).toMatch(/schedule\s+sch_a0{23}/);
    expect(human.stdout).toMatch(/monthly cost\s+\$12\.00\/month/);
    expect(human.stdout).toMatch(/time of day\s+06:00/);
    expect(JSON.parse(json.stdout)).toEqual(resource);
  });

  it("validates list filters and schedule IDs before calling the API", async () => {
    const { fetch } = transport(() => undefined);
    const cases: [string[], string][] = [
      [["schedules", "list", "--kind", "weekly"], "--kind must be one of"],
      [["schedules", "list", "--state", "deleted"], "--state must be one of"],
      [["schedules", "list", "--limit", "500"], "--limit must be 200 or less."],
      [["schedules", "show"], "Pass a schedule ID."],
      [["schedules", "show", "kw_a00000000000000000000000"], "Schedule ID must be a sch_"],
      [["schedules", "show", "sch_TOOSHORT"], "Schedule ID must be a sch_"],
      [["schedules", "rename", RANK], "Schedules command must be list, show"],
    ];
    for (const [argv, message] of cases) {
      const result = await runCli(argv, deps());
      expect(result.exitCode, argv.join(" ")).toBe(1);
      expect(result.stderr).toContain(message);
    }
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("schedules create", () => {
  it("previews a rank schedule, shows the cost change, and submits the review with --yes", async () => {
    const created = schedule({ id: RANK_TWO, name: "Weekly" });
    const { requests } = transport((method, path) => {
      if (method === "POST" && path === previewPath) return { body: preview() };
      if (method === "POST" && path === schedulesPath) return { status: 201, body: created };
      return undefined;
    });

    const result = await runCli(
      [
        "schedules",
        "create",
        "--kind",
        "rank",
        "--name",
        "Weekly",
        "--frequency",
        "weekly",
        "--time-of-day",
        "07:30",
        "--timezone",
        "Europe/Warsaw",
        "--jitter-minutes",
        "15",
        "--serp-depth",
        "20",
        "--provider-policy",
        "cheapest",
        "--yes",
        "--json",
        "--idempotency-key",
        "create-weekly-1",
      ],
      deps(),
    );

    expect(result.exitCode).toBe(0);
    const schedulePayload = {
      kind: "rank",
      name: "Weekly",
      cadence: {
        frequency: "weekly",
        time_of_day: "07:30",
        timezone: "Europe/Warsaw",
        jitter_minutes: 15,
      },
      settings: { serp_depth: 20, provider_policy: "cheapest" },
    };
    expect(requests.map((request) => `${request.method} ${request.path}`)).toEqual([
      `POST ${previewPath}`,
      `POST ${schedulesPath}`,
    ]);
    expect(requests[0]?.body).toEqual({ operation: "create", schedule: schedulePayload });
    expect(requests[0]?.headers.get("Idempotency-Key")).not.toBe("create-weekly-1");
    expect(requests[1]?.body).toEqual({
      ...schedulePayload,
      review: {
        expected_revision: "42",
        preview_token: "signed-preview-token",
        window_start: "2026-11-18T00:00:00.000Z",
      },
    });
    expect(requests[1]?.headers.get("Idempotency-Key")).toBe("create-weekly-1");
    expect(result.stderr).toMatch(/cost before\s+\$12\.00\/month/);
    expect(result.stderr).toMatch(/cost after\s+\$36\.00\/month/);
    expect(result.stderr).toMatch(/review reasons\s+cost_increase/);
    expect(JSON.parse(result.stdout)).toEqual(created);
  });

  it("creates without a prompt or review when the preview shows no increase", async () => {
    const confirm = vi.fn();
    const { requests } = transport((method, path) => {
      if (path === previewPath) return { body: noIncrease };
      if (method === "POST" && path === schedulesPath) return { status: 201, body: schedule() };
      return undefined;
    });

    const result = await runCli(
      ["schedules", "create", "--kind", "rank", "--name", "Manual", "--frequency", "manual"],
      deps({ confirm }),
    );

    expect(result.exitCode).toBe(0);
    expect(confirm).not.toHaveBeenCalled();
    expect(requests[1]?.body).toEqual({
      kind: "rank",
      name: "Manual",
      cadence: { frequency: "manual" },
    });
    expect(result.stderr).toBe("");
    expect(result.stdout).toMatch(/kind\s+rank/);
  });

  it("builds an AI schedule from flags", async () => {
    const created = schedule({ id: AI, kind: "ai", name: "Prompts" });
    const { requests } = transport((method, path) => {
      if (path === previewPath) return { body: noIncrease };
      if (method === "POST" && path === schedulesPath) return { status: 201, body: created };
      return undefined;
    });

    const result = await runCli(
      [
        "schedules",
        "create",
        "--kind",
        "ai",
        "--name",
        "Prompts",
        "--cron-expression",
        "0 6 * * 1",
        "--timezone",
        "UTC",
        "--config-json",
        '{"models":["example"]}',
        "--enabled",
        "false",
      ],
      deps(),
    );

    expect(result.exitCode).toBe(0);
    expect(requests[1]?.body).toEqual({
      kind: "ai",
      name: "Prompts",
      cron: "0 6 * * 1",
      timezone: "UTC",
      configuration: { models: ["example"] },
      enabled: false,
    });
  });

  it("sends a complete --input-json body", async () => {
    const body = {
      kind: "ai",
      name: "Prompts",
      cron: "0 6 * * 1",
      timezone: "UTC",
      configuration: {},
      consent: true,
    };
    const { requests } = transport((method, path) => {
      if (path === previewPath) return { body: noIncrease };
      if (method === "POST" && path === schedulesPath)
        return { status: 201, body: schedule({ id: AI, kind: "ai" }) };
      return undefined;
    });

    const result = await runCli(
      ["schedules", "create", "--input-json", JSON.stringify(body)],
      deps(),
    );

    expect(result.exitCode).toBe(0);
    expect(requests[0]?.body).toEqual({ operation: "create", schedule: body });
    expect(requests[1]?.body).toEqual(body);
  });

  it("rejects incomplete or mixed create input before calling the API", async () => {
    const { fetch } = transport(() => undefined);
    const cases: [string[], string][] = [
      [["schedules", "create", "--name", "x"], "requires --kind rank or ai"],
      [
        ["schedules", "create", "--kind", "local_monitor", "--name", "x"],
        "requires --kind rank or ai",
      ],
      [["schedules", "create", "--kind", "rank"], "requires --name"],
      [
        ["schedules", "create", "--kind", "rank", "--name", "x"],
        "Rank schedules require --frequency.",
      ],
      [
        [
          "schedules",
          "create",
          "--kind",
          "rank",
          "--name",
          "x",
          "--frequency",
          "daily",
          "--config-json",
          "{}",
        ],
        "--config-json and --enabled apply to AI schedules.",
      ],
      [
        [
          "schedules",
          "create",
          "--kind",
          "rank",
          "--name",
          "x",
          "--frequency",
          "daily",
          "--clear-cron-expression",
        ],
        "--clear-cron-expression applies to schedules update.",
      ],
      [
        ["schedules", "create", "--kind", "rank", "--name", "x", "--frequency", "hourly"],
        "--frequency must be one of",
      ],
      [
        [
          "schedules",
          "create",
          "--kind",
          "rank",
          "--name",
          "x",
          "--frequency",
          "daily",
          "--serp-depth",
          "30",
        ],
        "--serp-depth must be one of 10, 20, 50, 100.",
      ],
      [
        [
          "schedules",
          "create",
          "--kind",
          "rank",
          "--name",
          "x",
          "--frequency",
          "daily",
          "--jitter-minutes",
          "121",
        ],
        "--jitter-minutes must be an integer from 0 through 120.",
      ],
      [
        ["schedules", "create", "--kind", "ai", "--name", "x", "--cron-expression", "0 6 * * *"],
        "AI schedules require --cron-expression, --timezone, and --config-json.",
      ],
      [
        ["schedules", "create", "--kind", "ai", "--name", "x", "--frequency", "daily"],
        "rank cadence and settings flags do not apply",
      ],
      [
        ["schedules", "create", "--kind", "ai", "--name", "x", "--clear-cron-expression"],
        "AI schedules always need a cron expression.",
      ],
      [
        [
          "schedules",
          "create",
          "--kind",
          "ai",
          "--name",
          "x",
          "--cron-expression",
          "0 6 * * *",
          "--timezone",
          "UTC",
          "--config-json",
          "[]",
        ],
        "--config-json must be a JSON object.",
      ],
      [
        ["schedules", "create", "--input-json", '{"kind":"rank"}', "--name", "x"],
        "Pass either --input-json or schedule flags, not both.",
      ],
      [
        ["schedules", "create", "--input-json", '{"kind":"data_sync"}'],
        "requires --kind rank or ai",
      ],
    ];
    for (const [argv, message] of cases) {
      const result = await runCli(argv, deps());
      expect(result.exitCode, argv.join(" ")).toBe(1);
      expect(result.stderr, argv.join(" ")).toContain(message);
    }
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("schedules update and state changes", () => {
  it("asks before raising cost and sends the reviewed rank patch after a yes", async () => {
    const confirm = vi.fn(async () => true);
    const updated = schedule({ name: "Twice daily" });
    const { requests } = transport((method, path) => {
      if (path === previewPath) return { body: preview() };
      if (method === "PATCH" && path === `${schedulesPath}/${RANK}`) return { body: updated };
      return undefined;
    });

    const result = await runCli(
      [
        "schedules",
        "update",
        RANK,
        "--name",
        "Twice daily",
        "--frequency",
        "custom_cron",
        "--cron-expression",
        "0 6,18 * * *",
        "--json",
      ],
      deps({ confirm }),
    );

    expect(result.exitCode).toBe(0);
    expect(confirm).toHaveBeenCalledOnce();
    const patch = {
      kind: "rank",
      name: "Twice daily",
      cadence: { frequency: "custom_cron", cron_expression: "0 6,18 * * *" },
    };
    expect(requests[0]?.body).toEqual({ operation: "update", schedule_id: RANK, schedule: patch });
    expect(requests[1]?.body).toEqual({
      ...patch,
      review: {
        expected_revision: "42",
        preview_token: "signed-preview-token",
        window_start: "2026-11-18T00:00:00.000Z",
      },
    });
    expect(JSON.parse(result.stdout)).toEqual(updated);
  });

  it("changes nothing when the cost increase is declined", async () => {
    const { requests } = transport((_method, path) =>
      path === previewPath ? { body: preview() } : undefined,
    );

    const result = await runCli(
      ["schedules", "update", RANK, "--frequency", "daily"],
      deps({ confirm: vi.fn(async () => false) }),
    );

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("Schedule change cancelled. Nothing was changed.");
    expect(requests.map((request) => request.method)).toEqual(["POST"]);
  });

  it("never confirms a review without a terminal or --yes", async () => {
    const { requests } = transport((_method, path) =>
      path === previewPath ? { body: preview() } : undefined,
    );

    const result = await runCli(["schedules", "resume", RANK], deps());

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toMatch(/cost after\s+\$36\.00\/month/);
    expect(result.stderr).toContain("run the command again with --yes");
    expect(requests).toHaveLength(1);
  });

  it("asks when the API reports a review even if the cost does not rise", async () => {
    const confirm = vi.fn(async () => true);
    const reviewOnly = preview({
      cost_after_cents: 1200,
      review_reasons: ["manual_to_scheduled"],
    });
    const { requests } = transport((method, path) => {
      if (path === previewPath) return { body: reviewOnly };
      if (method === "PATCH") return { body: schedule() };
      return undefined;
    });

    const result = await runCli(["schedules", "resume", RANK], deps({ confirm }));

    expect(result.exitCode).toBe(0);
    expect(confirm).toHaveBeenCalledOnce();
    expect(requests[1]?.body).toMatchObject({
      state: "active",
      review: { expected_revision: "42" },
    });
  });

  it("asks for a cost increase that needs no review and writes without one", async () => {
    const confirm = vi.fn(async () => true);
    const { requests } = transport((method, path) => {
      if (path === previewPath)
        return {
          body: preview({ requires_review: false, preview_token: null, review_reasons: [] }),
        };
      if (method === "PATCH") return { body: schedule() };
      return undefined;
    });

    const result = await runCli(["schedules", "resume", RANK], deps({ confirm }));

    expect(result.exitCode).toBe(0);
    expect(confirm).toHaveBeenCalledOnce();
    expect(requests[1]?.body).toEqual({ state: "active" });
  });

  it("refuses a required review that has no preview token", async () => {
    const { requests } = transport((_method, path) =>
      path === previewPath
        ? {
            body: preview({
              preview_token: null,
              review_reasons: ["price_unknown"],
              cost_after_cents: null,
            }),
          }
        : undefined,
    );

    const result = await runCli(["schedules", "resume", RANK, "--yes"], deps());

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("returned no preview token");
    expect(result.stderr).toMatch(/cost after\s+unknown/);
    expect(requests).toHaveLength(1);
  });

  it("builds AI property patches and clears a rank cron expression", async () => {
    const { requests } = transport((method, path) => {
      if (path === previewPath) return { body: noIncrease };
      if (method === "PATCH" && path.endsWith(AI))
        return { body: schedule({ id: AI, kind: "ai" }) };
      if (method === "PATCH") return { body: schedule() };
      return undefined;
    });

    const ai = await runCli(
      ["schedules", "update", AI, "--name", "Prompts", "--timezone", "UTC", "--config-json", "{}"],
      deps(),
    );
    const rank = await runCli(
      ["schedules", "update", RANK, "--clear-cron-expression", "--serp-depth", "50"],
      deps(),
    );

    expect(ai.stderr).toBe("");
    expect(ai.exitCode).toBe(0);
    expect(rank.exitCode).toBe(0);
    expect(requests[1]?.body).toEqual({
      kind: "ai",
      name: "Prompts",
      timezone: "UTC",
      configuration: {},
    });
    expect(requests[3]?.body).toEqual({
      kind: "rank",
      cadence: { cron_expression: null },
      settings: { serp_depth: 50 },
    });
  });

  it("passes an --input-json update body through", async () => {
    const body = { kind: "rank", target: { keyword_ids: [KEYWORD] } };
    const { requests } = transport((method, path) => {
      if (path === previewPath) return { body: noIncrease };
      if (method === "PATCH") return { body: schedule() };
      return undefined;
    });

    const result = await runCli(
      ["schedules", "update", RANK, "--input-json", JSON.stringify(body)],
      deps(),
    );

    expect(result.exitCode).toBe(0);
    expect(requests[0]?.body).toEqual({ operation: "update", schedule_id: RANK, schedule: body });
    expect(requests[1]?.body).toEqual(body);
  });

  it("rejects update input that does not fit the schedule kind", async () => {
    const { fetch } = transport(() => undefined);
    const cases: [string[], string][] = [
      [["schedules", "update", RANK], "Pass at least one schedule change."],
      [["schedules", "update", AI], "Pass at least one schedule change."],
      [["schedules", "update", LOCAL, "--name", "x"], "accept only pause, resume, or archive"],
      [["schedules", "update", SYNC, "--name", "x"], "accept only pause, resume, or archive"],
      [
        ["schedules", "update", RANK, "--enabled", "true"],
        "Use schedules pause or schedules resume",
      ],
      [
        ["schedules", "update", RANK, "--config-json", "{}"],
        "--config-json applies to AI schedules.",
      ],
      [
        ["schedules", "update", AI, "--serp-depth", "10"],
        "rank cadence and settings flags do not apply",
      ],
      [
        ["schedules", "update", RANK, "--cron-expression", "0 6 * * *", "--clear-cron-expression"],
        "Pass either --cron-expression or --clear-cron-expression, not both.",
      ],
      [
        ["schedules", "update", RANK, "--jitter-minutes", "1.5"],
        "--jitter-minutes must be an integer",
      ],
      [
        ["schedules", "update", RANK, "--input-json", "{}", "--frequency", "daily"],
        "Pass either --input-json or schedule flags, not both.",
      ],
      [
        ["schedules", "resume", LOCAL],
        "Resuming a local monitor needs approval in the Bisibility app.",
      ],
      [
        ["schedules", "archive", SYNC],
        "Data sync schedules cannot be archived. Pause them instead.",
      ],
    ];
    for (const [argv, message] of cases) {
      const result = await runCli(argv, deps());
      expect(result.exitCode, argv.join(" ")).toBe(1);
      expect(result.stderr, argv.join(" ")).toContain(message);
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ["pause", RANK, "paused"],
    ["pause", SYNC, "paused"],
    ["pause", LOCAL, "paused"],
    ["archive", RANK, "archived"],
    ["archive", LOCAL, "archived"],
  ])("%s %s writes the state without a preview", async (action, id, state) => {
    const resource = schedule({ id, state });
    const { requests } = transport((method, path) =>
      method === "PATCH" && path === `${schedulesPath}/${id}` ? { body: resource } : undefined,
    );

    const result = await runCli(["schedules", action, id, "--json"], deps());

    expect(result.exitCode).toBe(0);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.body).toEqual({ state });
    expect(JSON.parse(result.stdout)).toEqual(resource);
  });

  it("resumes a data sync after a preview with no increase", async () => {
    const { requests } = transport((method, path) => {
      if (path === previewPath) return { body: noIncrease };
      if (method === "PATCH")
        return { body: schedule({ id: SYNC, kind: "search_console_import" }) };
      return undefined;
    });

    const result = await runCli(["schedules", "resume", SYNC], deps());

    expect(result.exitCode).toBe(0);
    expect(requests[0]?.body).toEqual({
      operation: "update",
      schedule_id: SYNC,
      schedule: { state: "active" },
    });
    expect(requests[1]?.body).toEqual({ state: "active" });
  });

  it("prints only the preview for --dry-run, including pause", async () => {
    const { requests } = transport((_method, path) =>
      path === previewPath
        ? { body: preview({ capacity: { exceeded: true, dimensions: {} } }) }
        : undefined,
    );

    const human = await runCli(
      ["schedules", "update", RANK, "--frequency", "daily", "--dry-run"],
      deps(),
    );
    const json = await runCli(["schedules", "pause", RANK, "--dry-run", "--json"], deps());

    expect(human.exitCode).toBe(0);
    expect(human.stdout).toContain("Dry run: nothing was changed.");
    expect(human.stdout).toMatch(/plan capacity\s+exceeded/);
    expect(JSON.parse(json.stdout)).toEqual(
      preview({ capacity: { exceeded: true, dimensions: {} } }),
    );
    expect(requests.map((request) => request.path)).toEqual([previewPath, previewPath]);
    expect(requests[1]?.body).toEqual({
      operation: "update",
      schedule_id: RANK,
      schedule: { state: "paused" },
    });
  });
});

describe("schedules restore", () => {
  it("documents that the API has no restore operation and calls nothing", async () => {
    const { fetch } = transport(() => undefined);

    const result = await runCli(["schedules", "restore", RANK], deps());
    const invalid = await runCli(["schedules", "restore", "kw_a00000000000000000000000"], deps());

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toBe(`${SCHEDULE_RESTORE_UNAVAILABLE}\n`);
    expect(invalid.stderr).toContain("Schedule ID must be a sch_");
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("schedules move", () => {
  it("previews set_schedule and moves keywords through keywords.setSchedule", async () => {
    const response = {
      operation: "set_schedule",
      results: [
        { keyword_id: KEYWORD, status: "updated" },
        { keyword_id: KEYWORD_TWO, status: "not_found" },
      ],
    };
    const { requests } = transport((method, path) => {
      if (path === previewPath) return { body: preview() };
      if (method === "POST" && path === "/keywords/bulk") return { body: response };
      return undefined;
    });

    const result = await runCli(
      [
        "schedules",
        "move",
        KEYWORD,
        "--keyword-ids",
        `${KEYWORD_TWO},${KEYWORD}`,
        "--to",
        RANK,
        "--yes",
        "--json",
        "--idempotency-key",
        "move-1",
      ],
      deps(),
    );

    expect(result.exitCode).toBe(0);
    expect(requests[0]?.body).toEqual({
      operation: "set_schedule",
      keyword_ids: [KEYWORD, KEYWORD_TWO],
      schedule_id: RANK,
    });
    expect(requests[1]?.body).toEqual({
      operation: "set_schedule",
      keyword_ids: [KEYWORD, KEYWORD_TWO],
      schedule_id: RANK,
      review: {
        expected_revision: "42",
        preview_token: "signed-preview-token",
        window_start: "2026-11-18T00:00:00.000Z",
      },
    });
    expect(requests[1]?.headers.get("X-Bisibility-Project")).toBe(PROJECT);
    expect(requests[1]?.headers.get("Idempotency-Key")).toBe("move-1");
    expect(JSON.parse(result.stdout)).toEqual(response);
  });

  it("moves keywords to manual and prints per-keyword statuses", async () => {
    const response = {
      operation: "set_schedule",
      results: [{ keyword_id: KEYWORD, status: "updated" }],
    };
    const { requests } = transport((method, path) => {
      if (path === previewPath)
        return {
          body: preview({
            cost_after_cents: 0,
            requires_review: false,
            preview_token: null,
            review_reasons: [],
          }),
        };
      if (method === "POST" && path === "/keywords/bulk") return { body: response };
      return undefined;
    });

    const result = await runCli(
      ["schedules", "move", "--keyword-id", KEYWORD, "--to", "manual", "--project", PROJECT],
      deps(),
    );

    expect(result.exitCode).toBe(0);
    expect(requests[1]?.body).toEqual({
      operation: "set_schedule",
      keyword_ids: [KEYWORD],
      schedule_id: null,
    });
    expect(result.stdout).toMatch(/kw_a0{23}\s+updated/);
  });

  it("validates the target and keyword IDs before calling the API", async () => {
    const { fetch } = transport(() => undefined);
    const cases: [string[], string][] = [
      [["schedules", "move", KEYWORD], "schedules move requires --to <schedule-id|manual>."],
      [["schedules", "move", KEYWORD, "--to", AI], "--to schedule ID must be a sch_ public ID"],
      [["schedules", "move", "--to", RANK], "schedules move requires at least one keyword ID."],
      [["schedules", "move", RANK, "--to", RANK], "Keyword ID 1 must be a kw_ public ID"],
    ];
    for (const [argv, message] of cases) {
      const result = await runCli(argv, deps());
      expect(result.exitCode, argv.join(" ")).toBe(1);
      expect(result.stderr, argv.join(" ")).toContain(message);
    }
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("schedule problems", () => {
  it("explains a 428 schedule_review_required from a write", async () => {
    transport((method, path) => {
      if (path === previewPath) return { body: noIncrease };
      if (method === "PATCH")
        return problem(428, "schedule_review_required", "This change needs a cost review.");
      return undefined;
    });

    const result = await runCli(["schedules", "update", RANK, "--name", "x"], deps());

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toBe(
      "API error 428 (schedule_review_required): This change needs a cost review. This change raises recurring cost and needs a cost review. Use 'bisibility schedules move' or 'bisibility schedules update', which preview the cost and ask for confirmation.\n",
    );
  });

  it.each([
    [
      "schedule_review_stale",
      { details: { reason: "price_changed" } },
      "API error 409 (schedule_review_stale): The review is stale. Reason: price_changed. The schedule or its price changed after the cost preview. Run the command again to get a fresh preview.",
    ],
    [
      "data_sync_connection_required",
      {},
      "API error 409 (data_sync_connection_required): The review is stale. This data sync needs its integration connected. Reconnect it in the Bisibility app, then try again.",
    ],
    [
      "schedule_local_conflict",
      { details: {} },
      "API error 409 (schedule_local_conflict): The review is stale. The local monitor changed at the same time. Check it with 'bisibility schedules show', then try again.",
    ],
  ])("explains the %s conflict", async (code, extra, message) => {
    transport((method) =>
      method === "PATCH" ? problem(409, code, "The review is stale.", extra) : undefined,
    );

    const result = await runCli(["schedules", "pause", RANK], deps());

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toBe(`${message}\n`);
  });

  it("keeps generic API problems unchanged", async () => {
    transport((method) =>
      method === "PATCH"
        ? problem(409, "check_schedule_not_empty", "Schedule has keywords.")
        : undefined,
    );

    const result = await runCli(["schedules", "archive", RANK], deps());

    expect(result.stderr).toBe("API error 409: Schedule has keywords.\n");
  });
});

describe("existing keyword commands", () => {
  it("keep updating keywords and explain the new schedule review gate", async () => {
    const keyword = {
      id: KEYWORD,
      project_id: PROJECT,
      text: "rank tracker",
      country: "United States",
      location: "United States",
      location_key: "US",
      language_code: "en",
      language_label: "English",
      device: "desktop",
      intent: null,
      topic: null,
      tags: [],
      target_url: null,
      latest_position: null,
      previous_position: null,
      ranking_url: null,
      schedule: null,
      created_at: "2026-11-01T00:00:00.000Z",
      updated_at: "2026-11-18T00:00:00.000Z",
    };
    let gated = false;
    const { requests } = transport((method, path) => {
      if (method !== "PATCH" || path !== `/keywords/${KEYWORD}`) return undefined;
      return gated
        ? problem(428, "schedule_review_required", "Review the new monthly cost.")
        : { body: keyword };
    });

    const updated = await runCli(
      ["keywords", "update", KEYWORD, "--keyword", "rank tracker", "--json"],
      deps(),
    );
    gated = true;
    const refused = await runCli(["keywords", "update", KEYWORD, "--frequency", "daily"], deps());

    expect(updated.stderr).toBe("");
    expect(updated.exitCode).toBe(0);
    expect(JSON.parse(updated.stdout)).toEqual(keyword);
    expect(requests[0]?.body).toEqual({ keyword: "rank tracker" });
    expect(refused.exitCode).toBe(1);
    expect(refused.stderr).toContain(
      "API error 428 (schedule_review_required): Review the new monthly cost.",
    );
    expect(refused.stderr).toContain("bisibility schedules move");
  });
});
