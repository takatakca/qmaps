import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminReviews from "@/pages/admin/AdminReviews";

const api = vi.hoisted(() => ({ read: vi.fn(), from: vi.fn(), toast: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: api.from } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "qa-admin" } }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: api.toast }) }));
vi.mock("@/components/admin/AdminLayout", () => ({ default: ({ children }: { children: ReactNode }) => <main>{children}</main> }));

const row = (status: string, body: string) => ({
  id: status, body, moderation_status: status, rating: 4, created_at: "2026-11-28T12:00:00Z",
  updated_at: "2026-11-29T12:00:00Z", business_id: "qa-business", user_id: "qa-author", hidden_reason: null,
});
const visible = row("visible", "Avis visible de recette");
const hidden = row("hidden", "Avis masqué de recette");
type Result = { data: Array<ReturnType<typeof row>> | null; error: { message: string } | null };
let host: HTMLDivElement;
let root: Root;
let previousScroll: typeof HTMLElement.prototype.scrollIntoView;

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  previousScroll = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = vi.fn();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  api.from.mockImplementation((table: string) => {
    expect(table).toBe("reviews");
    const query = (filter = "all") => ({
      select: () => query(filter), order: () => query(filter), limit: () => query(filter),
      eq: () => query("hidden"), neq: () => query("visible"),
      then: (resolve: (reply: Result) => unknown, reject: (reason: unknown) => unknown) =>
        Promise.resolve().then(() => api.read(filter)).then(resolve, reject),
    });
    return query();
  });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  if (previousScroll) HTMLElement.prototype.scrollIntoView = previousScroll;
  else delete HTMLElement.prototype.scrollIntoView;
  vi.unstubAllGlobals();
});

async function open() { await act(async () => root.render(<AdminReviews />)); }
async function selectHidden() {
  const box = host.querySelector<HTMLButtonElement>('[role="combobox"]')!;
  box.focus();
  await act(async () => box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
  const option = [...document.querySelectorAll('[role="option"]')].find(el => el.textContent?.trim() === "Masqués");
  expect(option).toBeInTheDocument();
  await act(async () => option!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
}
async function retry() {
  const button = [...host.querySelectorAll("button")].find(el => el.textContent?.trim() === "Réessayer");
  expect(button).toBeEnabled();
  await act(async () => button!.click());
}

describe("relecture des avis du tableau Classic", () => {
  it("ne confond pas un échec de lecture avec une liste dont le vide est confirmé", async () => {
    api.read.mockResolvedValueOnce({ data: null, error: { message: "Service indisponible" } })
      .mockResolvedValueOnce({ data: [], error: null });
    await open();
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de lire les avis.");
    expect(host).not.toHaveTextContent("Aucun avis.");
    await retry();
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host).toHaveTextContent("Aucun avis.");
    expect(api.read.mock.calls).toEqual([["all"], ["all"]]);
  });

  it("ignore une réponse du filtre précédent après l’affichage du filtre actif", async () => {
    let finishOld!: (value: Result) => void;
    api.read.mockImplementation((filter: string) => filter === "all"
      ? new Promise<Result>(resolve => { finishOld = resolve; })
      : Promise.resolve({ data: [hidden], error: null }));
    await open();
    await selectHidden();
    expect(host).toHaveTextContent(hidden.body);
    await act(async () => finishOld({ data: [visible], error: null }));
    expect(host).toHaveTextContent(hidden.body);
    expect(host).not.toHaveTextContent(visible.body);
    expect(host.querySelector('[role="combobox"]')).toHaveTextContent("Masqués");
  });

  it("relit le filtre courant sans ramener la file générale", async () => {
    api.read.mockResolvedValueOnce({ data: [visible], error: null })
      .mockResolvedValueOnce({ data: null, error: { message: "Service indisponible" } })
      .mockResolvedValueOnce({ data: [hidden], error: null });
    await open();
    await selectHidden();
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de lire les avis.");
    expect(host).not.toHaveTextContent(visible.body);
    await retry();
    expect(host).toHaveTextContent(hidden.body);
    expect(api.read.mock.calls).toEqual([["all"], ["hidden"], ["hidden"]]);
  });
});
