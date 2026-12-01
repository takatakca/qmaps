import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminClaims from "@/pages/admin/AdminClaims";

const api = vi.hoisted(() => ({ from: vi.fn(), orders: vi.fn(), limits: vi.fn(), statuses: vi.fn(), fences: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: api.from } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "fixture-admin" } }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/components/admin/AdminLayout", () => ({ default: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));

const time = "2026-11-28T12:00:00.123456+00:00";
const claimId = (n: number) => `ba650000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const fenceAt = (id: string) => `created_at.lt.${time},and(created_at.eq.${time},id.lt.${id})`;
const claim = (n: number, status = "pending") => ({
  id: claimId(n), business_id: claimId(1000 + n), user_id: "qa-claimant", status,
  contact_name: n === 1 ? "Demande ancienne de recette" : n === 900 ? "Dossier approuvé de recette" : `Demande ${n}`,
  created_at: time, business_email: "test@example.test", business: null,
});
const boundary = fenceAt(claimId(2));
let rows: Array<ReturnType<typeof claim>>;
let failNext: boolean;
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.resetAllMocks();
  rows = [...Array.from({ length: 101 }, (_, i) => claim(i + 1)), claim(900, "approved")];
  failNext = false;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  api.from.mockImplementation((table: string) => {
    expect(table).toBe("business_claim_requests");
    let chosen: string | null = null, cap = 0, before: string | null = null;
    const fields: string[] = [];
    const query = {
      select: () => query,
      order: (field: string, opts: unknown) => { fields.push(field); api.orders(field, opts); return query; },
      limit: (count: number) => { cap = count; api.limits(count); return query; },
      eq: (field: string, value: string) => { chosen = value; api.statuses(field, value); return query; },
      or: (expression: string) => { api.fences(expression); before = expression.split("id.lt.")[1]?.replace(/\)$/, "") ?? null; return query; },
      then: (resolve: (value: { data: typeof rows | null; error: unknown }) => unknown) => {
        const data = [...rows].filter(row => (!chosen || row.status === chosen) && (!before || row.id < before));
        if (fields.includes("id")) data.sort((a, b) => b.id.localeCompare(a.id));
        else data.reverse(); // All fixture rows have the same creation time.
        return Promise.resolve(failNext && before
          ? { data: null, error: { message: "Lecture momentanément indisponible" } }
          : { data: data.slice(0, cap), error: null }).then(resolve);
      },
    };
    return query;
  });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
const button = (label: string) => [...host.querySelectorAll("button")].find(item => item.textContent?.trim() === label);
async function click(label: string) {
  const action = button(label);
  expect(action, label).toBeEnabled();
  await act(async () => action!.click());
}
async function open() { await act(async () => root.render(<AdminClaims />)); }

describe("Classic admin claim queue pages", () => {
  it("reaches the oldest pending claim without an offset even after a previously loaded row leaves the queue", async () => {
    await open();
    expect(host).not.toHaveTextContent("Demande ancienne de recette");
    rows = rows.filter(row => row.id !== claimId(101));
    await click("Page suivante");
    expect(host).toHaveTextContent("Demande ancienne de recette");
    expect(host).toHaveTextContent("Page 2");
    expect(api.orders).toHaveBeenCalledWith("id", { ascending: false });
    expect(api.limits).toHaveBeenCalledWith(101);
    expect(api.fences).toHaveBeenCalledExactlyOnceWith(boundary);
    expect(button("Page suivante")).toBeDisabled();
  });

  it("retries the same page and restarts pagination when changing the review status", async () => {
    await open();
    failNext = true;
    await click("Page suivante");
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de lire les demandes");
    expect(host).not.toHaveTextContent("Aucune demande.");
    failNext = false;
    await click("Réessayer");
    expect(api.fences.mock.calls).toEqual([[boundary], [boundary]]);
    expect(host).toHaveTextContent("Demande ancienne de recette");
    await click("Approuvée");
    expect(api.statuses).toHaveBeenLastCalledWith("status", "approved");
    expect(api.fences).toHaveBeenCalledTimes(2);
    expect(host).toHaveTextContent("Dossier approuvé de recette");
    expect(host).not.toHaveTextContent("Demande ancienne de recette");
  });
});
