import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useSponsoredCampaignMetrics, type SponsoredMetricsBreakdown, type SponsoredMetricsRange } from "@/hooks/useSponsoredCampaigns";

const db = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://test.invalid", "test-key", {
    auth: { persistSession: false }, global: { fetch: db.fetch },
  }) };
});

type EventRow = {
  id: string; campaign_id: string; event_type: "click" | "impression"; placement: string; created_at: string;
};
let source: EventRow[];
let maxRows: number;
let failAfterCursor: boolean;
let repeatedPage: boolean;
let queries: URL[];
let host: HTMLDivElement;
let root: Root;

const day = 86400000;
const instant = (daysAgo: number) => new Date(Date.now() - daysAgo * day).toISOString();
const eventRows = (count: number, daysAgo = 1, start = 0, campaignId = "qmaps-qa-campaign"): EventRow[] =>
  Array.from({ length: count }, (_, index) => ({
    id: "00000000-0000-4000-8000-" + String(start + index + 1).padStart(12, "0"),
    campaign_id: campaignId,
    event_type: index === count - 1 ? "click" : "impression",
    placement: "home",
    created_at: instant(daysAgo),
  }));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  source = [];
  maxRows = 1000;
  failAfterCursor = false;
  repeatedPage = false;
  queries = [];
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  db.fetch.mockReset().mockImplementation(async (raw: string, options: RequestInit) => {
    const url = new URL(raw);
    expect(url.pathname).toBe("/rest/v1/sponsored_campaign_events");
    expect(options.method).toBe("GET");
    queries.push(url);
    const parameters = url.searchParams;
    const campaign = parameters.get("campaign_id")?.slice(3);
    const cursor = parameters.get("id")?.slice(3);
    const since = parameters.getAll("created_at").find(value => value.startsWith("gte."))?.slice(4);
    const until = parameters.getAll("created_at").find(value => value.startsWith("lt."))?.slice(3);
    const limit = Math.min(maxRows, Number(parameters.get("limit") ?? maxRows));
    const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), {
      status, headers: { "content-type": "application/json" },
    });
    if (failAfterCursor && cursor) return json({ message: "Temporary read failure" }, 503);
    const rows = source.filter(row => row.campaign_id === campaign && (!cursor || repeatedPage || row.id > cursor) &&
      (!since || row.created_at >= since) && (!until || row.created_at < until));
    if (parameters.get("order") === "id.asc") rows.sort((left, right) => left.id.localeCompare(right.id));
    return json(rows.slice(0, limit));
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function Probe({ range }: { range: SponsoredMetricsRange }) {
  const metrics = useSponsoredCampaignMetrics("qmaps-qa-campaign", range);
  return <output>{metrics.loading ? "loading" : JSON.stringify(metrics)}</output>;
}

async function read(range: SponsoredMetricsRange = "all"): Promise<SponsoredMetricsBreakdown> {
  await act(async () => root.render(<Probe range={range} />));
  for (let attempt = 0; attempt < 100 && host.textContent === "loading"; attempt++) {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
  }
  return JSON.parse(host.textContent ?? "");
}

it.each([1000, 137])("counts all campaign rows despite the backend page cap of %s", async cap => {
  maxRows = cap;
  source = [...eventRows(1005), ...eventRows(12, 1, 2000, "other-campaign")].reverse();
  const current = await read();
  expect(current).toMatchObject({ loading: false, impressions: 1004, clicks: 1 });
  expect(current.byPlacement).toEqual([{ placement: "home", impressions: 1004, clicks: 1 }]);
  expect(current.byDay).toHaveLength(1);
  expect(queries[0].searchParams.get("order")).toBe("id.asc");
  expect(queries.some(query => query.searchParams.has("id"))).toBe(true);
});

it("paginates both disjoint windows and keeps the cutoff identical across a window's pages", async () => {
  source = [...eventRows(1005, 3), ...eventRows(1102, 10, 2000), ...eventRows(8, -1, 4000)];
  const current = await read("7d");
  expect(current).toMatchObject({ impressions: 1004, clicks: 1, previous: { impressions: 1101, clicks: 1 } });
  const cutoffs = queries.map(query => query.searchParams.getAll("created_at").find(value => value.startsWith("lt.")));
  expect(cutoffs.every(Boolean)).toBe(true);
  expect(new Set(cutoffs).size).toBe(2);
  expect(queries.every(query => query.searchParams.get("campaign_id") === "eq.qmaps-qa-campaign")).toBe(true);
});

it.each([
  [10000, null, 9999],
  [10001, "limit", 0],
] as const)("does not publish partial totals when %s events reach the bound", async (rows, error, impressions) => {
  source = eventRows(rows);
  const current = await read();
  expect(current).toMatchObject({ error, impressions });
  expect(queries).toHaveLength(21);
  expect(queries[20].searchParams.get("limit")).toBe("1");
});

it("discards partial figures if a later page fails", async () => {
  source = eventRows(1005);
  failAfterCursor = true;
  const current = await read();
  expect(current).toMatchObject({ error: "unavailable", impressions: 0, clicks: 0, byPlacement: [], byDay: [] });
  expect(queries).toHaveLength(2);
});


it("rejects a repeated page rather than counting the same IDs twice", async () => {
  source = eventRows(1005);
  repeatedPage = true;
  const current = await read();
  expect(current).toMatchObject({ error: "unavailable", impressions: 0, clicks: 0 });
  expect(queries).toHaveLength(2);
});
