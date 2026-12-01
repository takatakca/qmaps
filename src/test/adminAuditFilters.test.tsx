import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminAuditLogs from "@/pages/admin/AdminAuditLogs";

const read = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: read } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "qa-admin" } }) }));
vi.mock("@/components/admin/AdminLayout", () => ({ default: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));

const category = { id: "audit-category", action: "category_updated", target_type: "category", target_id: "ancienne-catégorie", admin_user_id: "qa-admin", metadata: {}, created_at: "2026-11-28" };
const report = { ...category, id: "audit-report", action: "report_reviewed", target_type: "report", target_id: "signalement-attendu" };
type Reply = { data: Array<typeof category> | null; error: { message: string } | null };
let overrides: Map<string, Reply | Promise<Reply>>;
let host: HTMLDivElement;
let root: Root;
let previousScroll: typeof HTMLElement.prototype.scrollIntoView;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  previousScroll = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = vi.fn();
  overrides = new Map();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  read.mockReset();
  read.mockImplementation((table: string) => {
    expect(table).toBe("admin_audit_logs");
    let action = "all", target = "all";
    const query = {
      select: () => query, order: () => query, limit: () => query, abortSignal: () => query,
      eq: (name: string, value: string) => {
        if (name === "action") action = value;
        if (name === "target_type") target = value;
        return query;
      },
      then: (resolve: (value: Reply) => unknown) => Promise.resolve(overrides.get(`${action}/${target}`) ?? {
        data: [category, report].filter(row => (action === "all" || row.action === action) && (target === "all" || row.target_type === target)), error: null,
      }).then(resolve),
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
