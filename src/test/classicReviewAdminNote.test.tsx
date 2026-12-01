import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminReviewModeration from "@/pages/admin/AdminReviewModeration";

const api = vi.hoisted(() => ({ from: vi.fn(), getUser: vi.fn(), insert: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: api.from, auth: { getUser: api.getUser } } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ isAdmin: true }) }));
vi.mock("@/components/admin/AdminLayout", () => ({ default: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));

const reviewId = "f8133d71-1382-490c-981f-47bb7e0681a9";
const review = { id: reviewId, body: "Avis à examiner", rating: 3, user_id: "reviewer", business_id: "cafe", moderation_status: "visible", created_at: "2026-11-27" };
const note = "Vérifier le reçu du commerce.";

let auditRows: unknown[];
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  auditRows = [];
  api.from.mockReset();
  api.getUser.mockReset();
  api.insert.mockReset();
  api.getUser.mockResolvedValue({ data: { user: { id: "qa-admin" } }, error: null });
  const tables: Record<string, unknown[]> = {
    review_trust_scores: [{ review_id: reviewId }],
    reviews: [review],
    businesses: [{ id: "cafe", name: "Café de test", city: "Montréal" }],
    profiles: [{ id: "reviewer", display_name: "Client de test" }],
    review_moderation_signals: [],
    review_moderation_actions: auditRows,
  };
  api.from.mockImplementation((table: string) => {
    if (!Object.prototype.hasOwnProperty.call(tables, table)) throw new Error("Unexpected table " + table);
    const query = {
      select: () => query, order: () => query, in: () => query, limit: () => query,
      then: (resolve: (value: { data: unknown[]; error: null }) => unknown) =>
        Promise.resolve({ data: tables[table], error: null }).then(resolve),
    };
    return table === "review_moderation_actions" ? { ...query, insert: api.insert } : query;
  });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
const noteField = () => host.querySelector<HTMLTextAreaElement>('textarea[placeholder="Note interne…"]');
const noteButton = () => [...host.querySelectorAll("button")].find(el => /^(Ajouter|Enregistrement…)$/.test(el.textContent ?? ""));
const noteAlert = () => host.querySelector('[role="alert"]');

async function writeNote() {
  await act(async () => root.render(<AdminReviewModeration />));
  const field = noteField()!;
  expect(field).not.toBeNull();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, note);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(field).toHaveValue(note);
  await act(async () => noteButton()!.click());
  return field;
}

describe("classic admin review notes", () => {
  it("retains a refused write, reports the failure, and clears only after a successful manual retry", async () => {
    api.insert.mockResolvedValueOnce({ error: { message: "Service momentanément indisponible" } });
    api.insert.mockImplementationOnce(async () => {
      auditRows.push({ id: "admin-note", review_id: reviewId, action: "add_note", reason: note, created_at: "2026-12-01" });
      return { error: null };
    });
    const field = await writeNote();
    expect(noteAlert()).toHaveTextContent("L’enregistrement de la note n’a pas été confirmé");
    expect(field).toHaveValue(note);
    expect(api.insert).toHaveBeenCalledTimes(1);
    expect(api.insert).toHaveBeenCalledWith({ review_id: reviewId, actor_user_id: "qa-admin", action: "add_note", reason: note, metadata: {} });
    await act(async () => noteButton()!.click());
    expect(noteField()).toHaveValue("");
    expect(noteAlert()).toBeNull();
    expect(api.insert).toHaveBeenCalledTimes(2);
    expect(host).toHaveTextContent("Historique de modération");
    expect(host).toHaveTextContent(note);
  });

  it("does not discard the draft or attempt an insert when the admin session cannot be confirmed", async () => {
    api.getUser.mockResolvedValueOnce({ data: { user: null }, error: { message: "Session expirée" } });
    const field = await writeNote();
    expect(field).toHaveValue(note);
    expect(noteAlert()).toHaveTextContent("L’enregistrement de la note n’a pas été confirmé");
    expect(api.insert).not.toHaveBeenCalled();
  });

  it("keeps the draft visible and blocks repeated clicks until the one request finishes", async () => {
    let confirmSave!: (value: { error: null }) => void;
    api.insert.mockImplementationOnce(() => new Promise(resolve => { confirmSave = resolve; }));
    const field = await writeNote();
    const button = noteButton()!;
    expect(button).toBeDisabled();
    expect(field).toHaveValue(note);
    await act(async () => button.click());
    expect(api.insert).toHaveBeenCalledTimes(1);
    await act(async () => confirmSave({ error: null }));
    expect(noteField()).toHaveValue("");
    expect(noteButton()).toHaveTextContent("Ajouter");
    expect(host.querySelector('[role="status"]')).toHaveTextContent("Note enregistrée.");
  });
});
