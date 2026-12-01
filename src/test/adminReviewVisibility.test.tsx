import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminReviews from "@/pages/admin/AdminReviews";

const api = vi.hoisted(() => ({ from: vi.fn(), equal: vi.fn(), different: vi.fn(), toast: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: api.from } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "qa-admin" } }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: api.toast }) }));
vi.mock("@/components/admin/AdminLayout", () => ({ default: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));

const rows = [
  ["visible", "Avis public ordinaire de recette"],
  ["trusted", "Avis public fiable de recette"],
  ["needs_review", "Avis public à examiner de recette"],
  ["hidden", "Avis masqué de recette"],
].map(([status, body]) => ({ id: status, body, moderation_status: status, rating: 4, created_at: "2026-11-28T12:00:00Z", business_id: "qa-business", user_id: "qa-author", hidden_reason: null }));
let host: HTMLDivElement;
let root: Root;
let previousScroll: typeof HTMLElement.prototype.scrollIntoView;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  previousScroll = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = vi.fn();
  vi.clearAllMocks();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  api.from.mockImplementation((table: string) => {
    expect(table).toBe("reviews");
    const query = (data: typeof rows) => ({
      select: () => query(data), order: () => query(data), limit: () => query(data),
      eq: (column: string, status: string) => { api.equal(column, status); return query(data.filter(row => row.moderation_status === status)); },
      neq: (column: string, status: string) => { api.different(column, status); return query(data.filter(row => row.moderation_status !== status)); },
      then: (resolve: (result: { data: typeof rows }) => unknown) => Promise.resolve({ data }).then(resolve),
    });
    return query(rows);
  });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  if (previousScroll) HTMLElement.prototype.scrollIntoView = previousScroll;
  else delete HTMLElement.prototype.scrollIntoView;
  vi.unstubAllGlobals();
});

async function select(...labels: string[]) {
  const box = host.querySelector<HTMLButtonElement>('[role="combobox"]');
  expect(box).toBeEnabled();
  box!.focus();
  await act(async () => box!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
  const option = [...document.querySelectorAll('[role="option"]')].find(el => labels.includes(el.textContent?.trim() ?? ""));
  expect(option, labels.join(" / ")).toBeInTheDocument();
  await act(async () => option!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
}

describe("Classic admin review visibility filter", () => {
  it("includes all non-hidden statuses rather than only the literal visible status", async () => {
    await act(async () => root.render(<AdminReviews />));
    expect(host).toHaveTextContent(rows[3].body);
    await select("Non masqués", "visible");
    for (const row of rows.slice(0, 3)) expect(host).toHaveTextContent(row.body);
    expect(host).not.toHaveTextContent(rows[3].body);
    expect(api.different).toHaveBeenCalledExactlyOnceWith("moderation_status", "hidden");
    expect(host.querySelector('[role="combobox"]')).toHaveTextContent("Non masqués");
  });

  it("still filters the hidden reviews separately", async () => {
    await act(async () => root.render(<AdminReviews />));
    await select("Masqués", "hidden");
    expect(host).toHaveTextContent(rows[3].body);
    for (const row of rows.slice(0, 3)) expect(host).not.toHaveTextContent(row.body);
    expect(api.equal).toHaveBeenCalledExactlyOnceWith("moderation_status", "hidden");
  });
});
