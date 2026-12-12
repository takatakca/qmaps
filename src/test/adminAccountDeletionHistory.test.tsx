import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminAccountDeletions from "@/pages/admin/AdminAccountDeletions";

const admin = vi.hoisted(() => ({ id: "qa-admin-a" }));
const api = vi.hoisted(() => ({ from: vi.fn(), update: vi.fn(), insert: vi.fn(), toast: vi.fn() }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: admin.id } }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: api.from } }));
vi.mock("@/components/admin/AdminLayout", () => ({ default: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
vi.mock("@/hooks/use-toast", () => ({ toast: api.toast }));

const now = "2026-12-02T09:00:00+00:00";
const first = { id: "60510000-0000-4000-8000-000000000001", user_id: "dossier-fictif-A", status: "processing",
  requested_at: now, updated_at: now, processed_by: null, processed_at: null, internal_note: null };
const second = { ...first, id: "60510000-0000-4000-8000-000000000002", user_id: "dossier-fictif-B", status: "pending" };
const past = { id: "60510000-0000-4000-8000-000000000003", request_id: first.id, actor_user_id: "qa-admin-fictif",
  event_type: "status_changed", created_at: now, note: "Prise en charge confirmée en recette", previous_status: "pending", new_status: "processing" };
const unavailable = "Impossible de charger l’historique de cette demande.";
const noEvents = "Aucun événement enregistré.";
const queueUnavailable = "Impossible de charger les demandes de suppression.";
const retryQueue = "Réessayer de charger les demandes";
type HistoryReply = { data: Array<typeof past> | null; error: { message: string } | null };
type QueueReply = { data: Array<typeof first> | null; error: { message: string } | null };
let host: HTMLDivElement;
let root: Root;
let scopes: { ids: string[]; account: string; signal?: AbortSignal }[];
let history: () => Promise<HistoryReply>;
let loadQueue: () => Promise<QueueReply>;
let requests: number;
let refreshedRows: typeof first[];
let exactReadIds: string[];

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.resetAllMocks();
  admin.id = "qa-admin-a";
  scopes = [];
  requests = 0;
  refreshedRows = [first, second];
  exactReadIds = [];
  history = async () => ({ data: [], error: null });
  loadQueue = async () => ({ data: refreshedRows, error: null });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  api.from.mockImplementation((table: string) => {
    if (table === "account_deletion_requests") return {
      select: () => ({
        order: () => ({ limit: () => {
          const read = () => { requests++; return loadQueue(); };
          return { abortSignal: read, then: (resolve: (value: QueueReply) => unknown) => read().then(resolve) };
        } }),
        eq: (field: string, id: string) => {
          expect(field).toBe("id");
          return { maybeSingle: async () => {
            exactReadIds.push(id);
            return { data: refreshedRows.find(item => item.id === id) ?? null, error: null };
          } };
        },
      }),
      update: api.update,
    };
    if (table !== "account_deletion_request_events") throw new Error("Unexpected table");
    return {
      select: () => {
        const scope: typeof scopes[number] = { ids: [], account: admin.id };
        const query = {
          eq: (key: string, id: string) => { expect(key).toBe("request_id"); scope.ids = [id]; return query; },
          in: (key: string, ids: string[]) => { expect(key).toBe("request_id"); scope.ids = ids; return query; },
          order: () => query,
          abortSignal: (signal: AbortSignal) => { scope.signal = signal; return query; },
          then: (resolve: (value: HistoryReply) => unknown) => { scopes.push(scope); return history().then(resolve); },
        };
        return query;
      },
      insert: api.insert,
    };
  });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function open() { await act(async () => root.render(<AdminAccountDeletions />)); }
function row(request: typeof first) {
  const name = [...host.querySelectorAll("p")].find(node => node.textContent === `Utilisateur : ${request.user_id}`);
  return name?.closest("div.bg-card") ?? null;
}
async function click(scope: Element | null, label: string | RegExp) {
  const button = [...(scope?.querySelectorAll("button") ?? [])].find(node => typeof label === "string"
    ? node.textContent?.trim() === label : label.test(node.textContent ?? ""));
  expect(button, String(label)).toBeEnabled();
  await act(async () => button!.click());
}

async function writeNote(request: typeof first, value: string) {
  const field = row(request)!.querySelector<HTMLTextAreaElement>("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return field;
}

const saveNote = "Ajouter note seulement";

function statusReply(outcome: "exact" | "missing" | "other", base: typeof first = first) {
  const filters: Array<[string, string]> = [];
  api.update.mockImplementation((patch: Record<string, unknown>) => {
    const result = {
      eq: (field: string, value: string) => { filters.push([field, value]); return result; },
      select: () => result,
      maybeSingle: async () => ({
        data: outcome === "missing" ? null : { ...base, ...patch, id: outcome === "other" ? second.id : base.id },
        error: null,
      }),
      // Old REST calls without a projection return no rows, even when there is no exception.
      then: (resolve: (value: { data: null; error: null }) => void) => resolve({ data: null, error: null }),
    };
    return result;
  });
  return filters;
}

describe("Classic administrator account deletion history", () => {
  it.each([false, true])("distinguishes a refused queue from a confirmed empty queue (empty=%s)", async empty => {
    loadQueue = async () => ({ data: null, error: { message: "Service de recette indisponible" } });
    await open();
    expect(host.querySelector('[role="alert"]')).toHaveTextContent(queueUnavailable);
    expect(host).not.toHaveTextContent("Aucune demande pour le moment.");
    expect(row(first)).toBeNull();
    loadQueue = async () => ({ data: empty ? [] : [first], error: null });
    await click(host, retryQueue);
    expect(host).not.toHaveTextContent(queueUnavailable);
    if (empty) expect(host).toHaveTextContent("Aucune demande pour le moment.");
    else expect(row(first)).toBeInTheDocument();
    expect(requests).toBe(2);
    expect(api.update).not.toHaveBeenCalled();
    expect(api.insert).not.toHaveBeenCalled();
  });

  it("does not offer unverified completion but displays a previously completed receipt", async () => {
    await open();
    expect([...row(first)!.querySelectorAll("button")].some(button => button.textContent?.trim() === "Complétée")).toBe(false);
    expect(api.update).not.toHaveBeenCalled();
    expect(api.insert).not.toHaveBeenCalled();
    refreshedRows = [{ ...first, status: "completed" }, second];
    await act(async () => { admin.id = "qa-admin-b"; root.render(<AdminAccountDeletions />); });
    expect(row(first)?.querySelector(".items-start")).toHaveTextContent("Complétée");
    expect([...row(first)!.querySelectorAll("button")].some(button => ["En attente", "En traitement", "Refusée", "Annulée"].includes(button.textContent?.trim() ?? ""))).toBe(false);
    expect(api.update).not.toHaveBeenCalled();
    expect(api.insert).not.toHaveBeenCalled();
  });

  it("permits only note and history controls on a completed request and confirms a note-only receipt", async () => {
    const completed = { ...first, status: "completed" };
    refreshedRows = [completed, second];
    const filters = statusReply("exact", completed);
    api.insert.mockImplementation(payload => ({ select: () => ({ maybeSingle: async () => ({
      data: payload, error: null,
    }) }) }));
    await open();
    expect([...row(completed)!.querySelectorAll("button")].map(button => button.textContent?.trim()))
      .toEqual([saveNote, "Afficher l'historique"]);
    const draft = "Note de suivi après clôture";
    await writeNote(completed, draft);
    await click(row(completed), saveNote);
    expect(api.update).toHaveBeenCalledExactlyOnceWith({ internal_note: draft });
    expect(filters).toEqual([["id", first.id], ["status", "completed"], ["updated_at", first.updated_at]]);
    expect(api.insert).toHaveBeenCalledExactlyOnceWith({ request_id: first.id, actor_user_id: admin.id,
      event_type: "note_added", previous_status: "completed", new_status: "completed", note: draft });
    expect(api.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Note ajoutée" }));
  });

  it("holds stale queue actions until a successful read without withdrawing or repeating the exact status receipt", async () => {
    statusReply("exact");
    api.insert.mockResolvedValue({ error: null });
    await open();
    loadQueue = async () => ({ data: null, error: { message: "Service de recette indisponible" } });
    await click(row(first), "Refusée");
    expect(api.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Mis à jour", description: "Statut : Refusée" }));
    expect(host).toHaveTextContent(queueUnavailable);
    expect(row(first)).toBeNull();
    expect(row(second)).toBeNull();
    expect(host).not.toHaveTextContent("Aucune demande pour le moment.");
    loadQueue = async () => ({ data: [{ ...first, status: "rejected", updated_at: "2026-12-02T09:01:00+00:00" }], error: null });
    await click(host, retryQueue);
    expect(row(first)?.querySelector(".items-start")).toHaveTextContent("Refusée");
    expect(host).not.toHaveTextContent(queueUnavailable);
    expect(requests).toBe(3);
    expect(api.update).toHaveBeenCalledOnce();
    expect(api.insert).toHaveBeenCalledOnce();
  });

  it("shows only the confirmed queue for the active administrator after a late previous read", async () => {
    let finish!: (value: QueueReply) => void;
    loadQueue = () => new Promise(resolve => { finish = resolve; });
    await open();
    admin.id = "qa-admin-b";
    loadQueue = async () => ({ data: [second], error: null });
    await open();
    expect(row(second)).toBeInTheDocument();
    await act(async () => finish({ data: [first], error: null }));
    expect(row(first)).toBeNull();
    expect(row(second)).toBeInTheDocument();
    expect(requests).toBe(2);
    expect(api.update).not.toHaveBeenCalled();
    expect(api.insert).not.toHaveBeenCalled();
  });

  it("shows a failed history read without calling it empty and retries only the opened request", async () => {
    history = async () => ({ data: null, error: { message: "Service de recette indisponible" } });
    await open();
    await click(row(first), /Afficher l'historique/);
    expect(row(first)?.querySelector('[role="alert"]')).toHaveTextContent(unavailable);
    expect(row(first)).not.toHaveTextContent(noEvents);
    expect(row(first)).not.toHaveTextContent("l'historique (0)");
    expect(row(second)).toBeInTheDocument();
    history = async () => ({ data: [past], error: null });
    await click(row(first), "Réessayer cet historique");
    expect(row(first)).toHaveTextContent(past.note);
    expect(scopes.map(scope => scope.ids)).toEqual([[first.id], [first.id]]);
    expect(requests).toBe(1);
    expect(api.update).not.toHaveBeenCalled();
    expect(api.insert).not.toHaveBeenCalled();
  });

  it("does not bulk-read unopened histories and presents an empty exact result as empty", async () => {
    await open();
    expect(scopes).toHaveLength(0);
    await click(row(second), /Afficher l'historique/);
    expect(row(second)).toHaveTextContent(noEvents);
    expect(row(first)).not.toHaveTextContent(noEvents);
    expect(scopes.map(scope => scope.ids)).toEqual([[second.id]]);
  });

  it("rereads the opened history after a confirmed change even when the list refresh resolves immediately", async () => {
    statusReply("exact");
    api.insert.mockImplementation(async () => {
      history = async () => ({ data: [past], error: null });
      return { error: null };
    });
    await open();
    await click(row(first), /Afficher l'historique/);
    expect(row(first)).toHaveTextContent(noEvents);
    await click(row(first), "Refusée");
    expect(row(first)).toHaveTextContent(past.note);
    expect(scopes.map(scope => scope.ids)).toEqual([[first.id], [first.id]]);
    expect(api.update).toHaveBeenCalledOnce();
    expect(api.insert).toHaveBeenCalledOnce();
  });

  it.each(["missing", "other"] as const)("does not log or claim success for a %s status write receipt", async outcome => {
    const filters = statusReply(outcome);
    api.insert.mockResolvedValue({ error: null });
    await open();
    const note = row(first)!.querySelector<HTMLTextAreaElement>("textarea")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(note, "Note de recette conservée");
      note.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click(row(first), "Refusée");
    expect(api.insert).not.toHaveBeenCalled();
    expect(api.toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Mis à jour" }));
    expect(row(first)?.querySelector('[role="alert"]')).toHaveTextContent("Le changement de statut n’a pas été confirmé.");
    expect(row(first)?.querySelector("textarea")).toHaveValue("Note de recette conservée");
    const blocked = [...(row(first)?.querySelectorAll("button") ?? [])].find(node => node.textContent === "Refusée");
    expect(blocked).toBeDisabled();
    expect(filters).toEqual([["id", first.id], ["status", first.status], ["updated_at", first.updated_at]]);

    refreshedRows = [{ ...first, status: "rejected", updated_at: "2026-12-02T09:01:00+00:00" }, second];
    await click(row(first), "Vérifier cette demande");
    expect(row(first)?.querySelector('[role="alert"]')).toBeNull();
    expect(row(first)?.querySelector("textarea")).toHaveValue("Note de recette conservée");
    expect(exactReadIds).toEqual([first.id]);
    expect(requests).toBe(1);
    expect(api.update).toHaveBeenCalledOnce();
    expect(api.insert).not.toHaveBeenCalled();
  });

  it("does not present a failed audit as confirmed after the exact status receipt", async () => {
    statusReply("exact");
    api.insert.mockResolvedValue({ error: { message: "Historique indisponible" } });
    await open();
    await click(row(first), "Refusée");
    expect(api.update).toHaveBeenCalledOnce();
    expect(api.insert).toHaveBeenCalledOnce();
    expect(api.toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Mis à jour" }));
    expect(api.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Statut confirmé, historique non confirmé" }));
    expect(requests).toBe(2);
  });

  it.each(["missing", "other"] as const)("retains a note and does not audit a %s note-only write receipt", async outcome => {
    const filters = statusReply(outcome);
    api.insert.mockResolvedValue({ error: null });
    await open();
    const draft = "Note seule de recette";
    const field = await writeNote(first, draft);
    await click(row(first), saveNote);
    expect(api.insert).not.toHaveBeenCalled();
    expect(api.toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Note ajoutée" }));
    expect(field).toHaveValue(draft);
    expect(row(first)?.querySelector('[role="alert"]')).toHaveTextContent("L’enregistrement de la note n’a pas été confirmé.");
    expect([...row(first)!.querySelectorAll("button")].find(button => button.textContent === saveNote)).toBeDisabled();
    expect(filters).toEqual([["id", first.id], ["status", first.status], ["updated_at", first.updated_at]]);

    refreshedRows = [{ ...first, internal_note: draft, updated_at: "2026-12-02T09:01:00+00:00" }, second];
    await click(row(first), "Vérifier cette demande");
    expect(row(first)?.querySelector('[role="alert"]')).toBeNull();
    expect(row(first)).toHaveTextContent(draft);
    expect(field).toHaveValue(draft);
    expect([...row(first)!.querySelectorAll("button")].find(button => button.textContent === saveNote)).toBeDisabled();
    expect(exactReadIds).toEqual([first.id]);
    expect(requests).toBe(1);
    expect(api.update).toHaveBeenCalledOnce();
    expect(api.insert).not.toHaveBeenCalled();
  });

  it.each([true, false])("confirms only the exact saved note and describes its separate audit (confirmed=%s)", async audited => {
    const filters = statusReply("exact");
    api.insert.mockImplementation(payload => ({ select: () => ({ maybeSingle: async () => ({
      data: audited ? payload : null, error: null,
    }) }) }));
    await open();
    const draft = "Précision de recette";
    await writeNote(first, draft);
    await click(row(first), saveNote);
    expect(api.update).toHaveBeenCalledExactlyOnceWith({ internal_note: draft });
    expect(filters).toEqual([["id", first.id], ["status", first.status], ["updated_at", first.updated_at]]);
    expect(api.insert).toHaveBeenCalledExactlyOnceWith({ request_id: first.id, actor_user_id: admin.id,
      event_type: "note_added", previous_status: first.status, new_status: first.status, note: draft });
    expect(api.toast).toHaveBeenCalledWith(expect.objectContaining({ title: audited ? "Note ajoutée" : "Note confirmée, historique non confirmé" }));
    if (!audited) expect(api.toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Note ajoutée" }));
    expect(row(first)?.querySelector("textarea")).toHaveValue("");
  });

  it("discards an in-flight history after the administrator account changes", async () => {
    let finish!: (value: HistoryReply) => void;
    history = () => new Promise(resolve => { finish = resolve; });
    await open();
    await click(row(first), /Afficher l'historique/);
    expect(scopes.map(scope => scope.account)).toEqual(["qa-admin-a"]);
    admin.id = "qa-admin-b";
    history = async () => ({ data: [], error: null });
    await open();
    expect(scopes[0].signal?.aborted).toBe(true);
    await act(async () => finish({ data: [past], error: null }));
    expect(host).not.toHaveTextContent(past.note);
    await click(row(first), /Afficher l'historique/);
    expect(row(first)).toHaveTextContent(noEvents);
    expect(scopes.map(scope => scope.account)).toEqual(["qa-admin-a", "qa-admin-b"]);
  });
});
