import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminAuditLogs from "@/pages/admin/AdminAuditLogs";

const { read, auth } = vi.hoisted(() => ({ read: vi.fn(), auth: { id: "qa-admin" } }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: read } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: auth.id } }) }));
vi.mock("@/components/admin/AdminLayout", () => ({ default: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));

const category = { id: "audit-category", action: "category_updated", target_type: "category", target_id: "ancienne-catégorie", admin_user_id: "qa-admin", metadata: {}, created_at: "2026-11-28" };
const report = { ...category, id: "audit-report", action: "report_reviewed", target_type: "report", target_id: "signalement-attendu" };
type Reply = { data: Array<typeof category> | null; error: { message: string } | null };
type Query = { action: string; target: string; cursor?: string; limit: number; order: unknown[][] };
const tiedTime = "2026-11-29T15:23:12.123456+00:00";
const auditId = (n: number) => `fbce77c1-e210-4ed1-aae7-${String(n).padStart(12, "0")}`;
const auditFixture = (n: number) => ({ ...report, id: auditId(n), created_at: tiedTime, target_id: `dossier-audit-${n}` });
const pageBoundary = `created_at.lt.${tiedTime},and(created_at.eq.${tiedTime},id.lt.${auditId(3)})`;
const fullPage = Array.from({ length: 202 }, (_, index) => auditFixture(202 - index));
let overrides: Map<string, Reply | Promise<Reply>>;
let queries: Query[];
let host: HTMLDivElement;
let root: Root;
let previousScroll: typeof HTMLElement.prototype.scrollIntoView;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  previousScroll = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = vi.fn();
  overrides = new Map();
  queries = [];
  auth.id = "qa-admin";
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  read.mockReset();
  read.mockImplementation((table: string) => {
    expect(table).toBe("admin_audit_logs");
    const observed: Query = { action: "all", target: "all", limit: Infinity, order: [] };
    const query = {
      select: () => query, abortSignal: () => query,
      order: (...args: unknown[]) => { observed.order.push(args); return query; },
      limit: (count: number) => { observed.limit = count; return query; },
      or: (cursor: string) => { observed.cursor = cursor; return query; },
      eq: (name: string, value: string) => {
        if (name === "action") observed.action = value;
        if (name === "target_type") observed.target = value;
        return query;
      },
      then: async (resolve: (value: Reply) => unknown) => {
        queries.push(observed);
        const { cursor, action, target, limit } = observed;
        const key = `${action}/${target}`;
        const reply = await (overrides.get(cursor ? `${key}/${cursor}` : key) ?? {
          data: [category, report].filter(row => (action === "all" || row.action === action) && (target === "all" || row.target_type === target)),
          error: null,
        });
        return resolve({ ...reply, data: reply.data?.slice(0, limit) ?? null });
      },
    };
    return query;
  });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  if (previousScroll) HTMLElement.prototype.scrollIntoView = previousScroll;
  else delete HTMLElement.prototype.scrollIntoView;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function openFilter(index: number) {
  const trigger = host.querySelectorAll<HTMLButtonElement>('[role="combobox"]')[index];
  expect(trigger).toBeInstanceOf(HTMLButtonElement);
  trigger.focus();
  await act(async () => trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
}

function options() { return [...document.querySelectorAll('[role="option"]')]; }
async function select(index: number, name: string) {
  await openFilter(index);
  const option = options().find(item => item.textContent?.trim() === name);
  expect(option, name).toBeInTheDocument();
  await act(async () => option!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
}

describe("Classic admin audit filters", () => {
  it("does not replace a settled filter view with an earlier response", async () => {
    await act(async () => root.render(<AdminAuditLogs />));
    let earlier!: (reply: Reply) => void;
    let later!: (reply: Reply) => void;
    overrides.set("category_updated/all", new Promise(resolve => { earlier = resolve; }));
    overrides.set("report_reviewed/all", new Promise(resolve => { later = resolve; }));
    await select(0, "Catégorie modifiée");
    await select(0, "Signalement traité");
    await act(async () => later({ data: [report], error: null }));
    expect(host).toHaveTextContent(report.target_id);
    await act(async () => earlier({ data: [category], error: null }));
    expect(host).toHaveTextContent(report.target_id);
    expect(host).not.toHaveTextContent(category.target_id);
  });

  it("keeps the selected target and previous target options on an empty intersection", async () => {
    await act(async () => root.render(<AdminAuditLogs />));
    await select(1, "category");
    await select(0, "Signalement traité");
    expect(host).toHaveTextContent("Aucune entrée.");
    expect(host.querySelectorAll('[role="combobox"]')[1]).toHaveTextContent("category");
    await openFilter(1);
    expect(options().map(el => el.textContent?.trim())).toEqual(expect.arrayContaining(["Toutes les cibles", "category", "report"]));
  });

  it("shows an unavailable audit without calling it empty and retries only the selected read", async () => {
    overrides.set("all/all", { data: null, error: { message: "Réseau indisponible" } });
    await act(async () => root.render(<AdminAuditLogs />));
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de charger le journal d’audit");
    expect(host).not.toHaveTextContent("Aucune entrée.");
    expect(host).not.toHaveTextContent("Aucune action");
    overrides.delete("all/all");
    const retry = [...host.querySelectorAll("button")].find(button => button.textContent === "Réessayer");
    expect(retry).toBeEnabled();
    await act(async () => retry!.click());
    expect(host).toHaveTextContent(report.target_id);
    expect(read.mock.calls).toEqual([["admin_audit_logs"], ["admin_audit_logs"]]);
  });
});


async function click(label: string) {
  const control = [...host.querySelectorAll("button")].find(button => button.textContent === label);
  expect(control, label).toBeEnabled();
  await act(async () => control!.click());
}

function auditTargets() {
  return [...host.querySelectorAll("p")].map(value => value.textContent).filter(value => value?.includes("dossier-audit-"));
}

function provideTwoPages() {
  overrides.set("all/all", { data: fullPage, error: null });
  overrides.set(`all/all/${pageBoundary}`, { data: [auditFixture(2), auditFixture(1)], error: null });
}

describe("Classic admin audit history", () => {
  it("can read the 201st audit even when all timestamps tie, without repeating the boundary or hidden sentinel", async () => {
    provideTwoPages();
    const warnings = vi.spyOn(console, "error");
    await act(async () => root.render(<AdminAuditLogs />));
    expect(auditTargets()).toHaveLength(200);
    expect(host).toHaveTextContent("dossier-audit-202");
    expect(host).toHaveTextContent("dossier-audit-3");
    expect(host).not.toHaveTextContent(/dossier-audit-[12](?!\d)/);
    await click("Entrées plus anciennes");
    expect(auditTargets()).toEqual(["report · dossier-audit-2", "report · dossier-audit-1"]);
    expect(queries).toEqual([
      { action: "all", target: "all", limit: 201, order: [["created_at", { ascending: false }], ["id", { ascending: false }]] },
      { action: "all", target: "all", limit: 201, order: [["created_at", { ascending: false }], ["id", { ascending: false }]], cursor: pageBoundary },
    ]);
    await click("Entrées plus récentes");
    expect(auditTargets()).toHaveLength(200);
    expect(queries.at(-1)?.cursor).toBeUndefined();
    expect(warnings.mock.calls.flat().join(" ")).not.toMatch(/two children with the same key/i);
  });

  it("resets on filter and administrator changes, ignoring a late response for the previous page", async () => {
    provideTwoPages();
    let restore!: (value: Reply) => void;
    overrides.set(`all/all/${pageBoundary}`, new Promise(resolve => { restore = resolve; }));
    await act(async () => root.render(<AdminAuditLogs />));
    await click("Entrées plus anciennes");
    await select(0, "Signalement traité");
    expect(host).toHaveTextContent(report.target_id);
    expect(queries.at(-1)).toMatchObject({ action: "report_reviewed" });
    expect(queries.at(-1)?.cursor).toBeUndefined();
    await act(async () => restore({ data: [auditFixture(1)], error: null }));
    expect(host).not.toHaveTextContent("dossier-audit-1");
    await select(0, "Toutes les actions");
    await click("Entrées plus anciennes");
    auth.id = "qa-second-admin";
    await act(async () => root.render(<AdminAuditLogs />));
    expect(queries.at(-1)?.cursor).toBeUndefined();
    expect(auditTargets()).toHaveLength(200);
  });

  it("does not call a failed older page empty and rereads only that page", async () => {
    provideTwoPages();
    overrides.set(`all/all/${pageBoundary}`, { data: null, error: { message: "Indisponible" } });
    await act(async () => root.render(<AdminAuditLogs />));
    await click("Entrées plus anciennes");
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de charger le journal d’audit");
    expect(host).not.toHaveTextContent("Aucune entrée.");
    overrides.set(`all/all/${pageBoundary}`, { data: [auditFixture(2)], error: null });
    await click("Réessayer");
    expect(auditTargets()).toEqual(["report · dossier-audit-2"]);
    expect(queries.map(query => query.cursor)).toEqual([undefined, pageBoundary, pageBoundary]);
  });

  it.each([{ id: "invalid-uuid" }, { created_at: "2026-11-29T15:23:12.1234567+00:00" }])(
    "refuses to build a continuation from an invalid boundary %j", async invalid => {
      const rows = [...fullPage];
      rows[199] = { ...rows[199], ...invalid };
      overrides.set("all/all", { data: rows, error: null });
      await act(async () => root.render(<AdminAuditLogs />));
      expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de charger le journal d’audit");
      expect(host).not.toHaveTextContent("Entrées plus anciennes");
      expect(queries.map(query => query.cursor)).toEqual([undefined]);
    },
  );
});
