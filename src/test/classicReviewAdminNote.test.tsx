import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminReviewModeration from "@/pages/admin/AdminReviewModeration";
import { useAdminReviewModeration, type ModerationFilters } from "@/hooks/useAdminReviewModeration";

const api = vi.hoisted(() => ({ from: vi.fn(), getUser: vi.fn(), insert: vi.fn(), invoke: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: api.from, auth: { getUser: api.getUser }, functions: { invoke: api.invoke } } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ isAdmin: true, user: { id: "qa-admin" } }) }));
vi.mock("@/components/admin/AdminLayout", () => ({ default: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));

const reviewId = "f8133d71-1382-490c-981f-47bb7e0681a9";
const review = { id: reviewId, body: "Avis à examiner", rating: 3, user_id: "reviewer", business_id: "cafe", moderation_status: "visible", created_at: "2026-11-27" };
const note = "Vérifier le reçu du commerce.";

type ReadResult = { data: unknown[] | null; error: { message: string } | null };
let reads: Record<string, ReadResult | Promise<ReadResult>>;
let auditRows: unknown[];
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  auditRows = [];
  reads = {};
  api.from.mockReset();
  api.getUser.mockReset();
  api.insert.mockReset();
  api.invoke.mockReset();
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
      select: () => query, order: () => query, in: () => query, limit: () => query, eq: () => query,
      then: (resolve: (value: ReadResult) => unknown) =>
        Promise.resolve(reads[table] ?? { data: tables[table], error: null }).then(resolve),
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


describe("classic admin review queue reads", () => {
  it.each(["review_trust_scores", "reviews", "review_moderation_signals"])(
    "never presents unavailable %s as a clean queue and retries only the read",
    async (table) => {
      reads[table] = { data: null, error: { message: "Réseau indisponible" } };
      await act(async () => root.render(<AdminReviewModeration />));

      expect(noteAlert()).toHaveTextContent("Impossible de charger les avis pour la modération");
      expect(host).not.toHaveTextContent("Aucun avis à examiner");
      expect(host).not.toHaveTextContent(review.body);
      expect(host).not.toHaveTextContent("Marquer fiable");
      expect(api.from.mock.calls.filter(([name]) => name === table)).toHaveLength(1);

      delete reads[table];
      const retry = [...host.querySelectorAll("button")].find(button => button.textContent === "Réessayer de charger les avis");
      expect(retry).toBeEnabled();
      await act(async () => retry!.click());
      expect(noteAlert()).toBeNull();
      expect(host).toHaveTextContent(review.body);
      expect(api.from.mock.calls.filter(([name]) => name === table)).toHaveLength(2);
      expect(api.insert).not.toHaveBeenCalled();
    },
  );

  it("does not reuse a previously loaded queue while returning to the same filter", async () => {
    function Queue({ status }: { status: ModerationFilters["status"] }) {
      const { loading, items } = useAdminReviewModeration({ status });
      return <p>{loading ? "Nouvelle lecture" : (items[0]?.review.body ?? "File vide")}</p>;
    }
    await act(async () => root.render(<Queue status="visible" />));
    expect(host).toHaveTextContent(review.body);

    let resolveHidden!: (value: ReadResult) => void;
    reads.review_trust_scores = new Promise(resolve => { resolveHidden = resolve; });
    await act(async () => root.render(<Queue status="hidden" />));
    expect(host).toHaveTextContent("Nouvelle lecture");

    let resolveVisible!: (value: ReadResult) => void;
    reads.review_trust_scores = new Promise(resolve => { resolveVisible = resolve; });
    await act(async () => root.render(<Queue status="visible" />));
    expect(host).toHaveTextContent("Nouvelle lecture");
    await act(async () => resolveHidden({ data: [], error: null }));
    expect(host).toHaveTextContent("Nouvelle lecture");
    await act(async () => resolveVisible({ data: [], error: null }));
    expect(host).toHaveTextContent("File vide");
    expect(api.insert).not.toHaveBeenCalled();
  });

  it("shows a verified empty queue without loading review details", async () => {
    reads.review_trust_scores = { data: [], error: null };
    await act(async () => root.render(<AdminReviewModeration />));
    expect(host).toHaveTextContent("Aucun avis à examiner pour ces filtres");
    expect(noteAlert()).toBeNull();
    expect(api.from).toHaveBeenCalledExactlyOnceWith("review_trust_scores");
  });
});


describe("classic admin review recalculation", () => {
  const computed = { source: "rules", review_id: reviewId, risk_score: 25 };
  const button = () => [...host.querySelectorAll("button")].find(el => /^(Recalculer|Recalcul en cours…)$/.test(el.textContent ?? ""));

  it.each([
    ["a transport error", { data: null, error: { message: "Réseau indisponible" } }],
    ["an HTTP 200 error envelope", { data: { ...computed, error: "service_role_missing" }, error: null }],
    ["a cached score", { data: { ...computed, source: "cached" }, error: null }],
    ["a score for a different review", { data: { ...computed, review_id: "wrong-review" }, error: null }],
  ])("does not record a fresh recalculation for %s", async (_label, response) => {
    api.invoke.mockResolvedValueOnce(response);
    await act(async () => root.render(<AdminReviewModeration />));
    await act(async () => button()!.click());

    expect(api.invoke).toHaveBeenCalledExactlyOnceWith("analyze-review-risk", { body: { review_id: reviewId, force: true } });
    expect(api.insert).not.toHaveBeenCalled();
    expect(noteAlert()).toHaveTextContent("Le recalcul de cet avis n’a pas été confirmé");
    expect(button()).toBeEnabled();
  });

  it("waits for a matching fresh result, avoids a second request, then records it once", async () => {
    let resolve!: (value: { data: typeof computed; error: null }) => void;
    api.invoke.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    api.insert.mockImplementationOnce(async () => {
      auditRows.push({ id: "score-audit", review_id: reviewId, action: "recompute_score", created_at: "2026-12-01" });
      return { error: null };
    });
    await act(async () => root.render(<AdminReviewModeration />));
    await act(async () => button()!.click());
    expect(button()).toBeDisabled();
    await act(async () => button()!.click());
    expect(api.invoke).toHaveBeenCalledTimes(1);
    expect(api.insert).not.toHaveBeenCalled();

    await act(async () => resolve({ data: computed, error: null }));
    expect(api.insert).toHaveBeenCalledExactlyOnceWith({ review_id: reviewId, actor_user_id: "qa-admin", action: "recompute_score", metadata: {} });
    expect(host).toHaveTextContent("Analyse calculée.");
    expect(host).toHaveTextContent("recompute_score");
  });

  it("does not claim that a refused audit was recorded or replay the calculation", async () => {
    api.invoke.mockResolvedValueOnce({ data: { ...computed, source: "rules+ai" }, error: null });
    api.insert.mockResolvedValueOnce({ error: { message: "Écriture refusée" } });
    await act(async () => root.render(<AdminReviewModeration />));
    await act(async () => button()!.click());
    expect(noteAlert()).toHaveTextContent("Analyse calculée, mais l’inscription dans l’historique n’a pas été confirmée");
    expect(api.invoke).toHaveBeenCalledTimes(1);
    expect(api.insert).toHaveBeenCalledTimes(1);
  });
});
