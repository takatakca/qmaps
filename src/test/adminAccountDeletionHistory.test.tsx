import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminAccountDeletions from "@/pages/admin/AdminAccountDeletions";

const admin = vi.hoisted(() => ({ id: "qa-admin-a" }));
const api = vi.hoisted(() => ({ from: vi.fn(), update: vi.fn(), insert: vi.fn() }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: admin.id } }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: api.from } }));
vi.mock("@/components/admin/AdminLayout", () => ({ default: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));

const now = "2026-12-02T09:00:00+00:00";
const first = { id: "60510000-0000-4000-8000-000000000001", user_id: "dossier-fictif-A", status: "processing", requested_at: now };
const second = { ...first, id: "60510000-0000-4000-8000-000000000002", user_id: "dossier-fictif-B", status: "pending" };
const past = { id: "60510000-0000-4000-8000-000000000003", request_id: first.id, actor_user_id: "qa-admin-fictif",
  event_type: "status_changed", created_at: now, note: "Prise en charge confirmée en recette", previous_status: "pending", new_status: "processing" };
const unavailable = "Impossible de charger l’historique de cette demande.";
const noEvents = "Aucun événement enregistré.";
type HistoryReply = { data: Array<typeof past> | null; error: { message: string } | null };
let host: HTMLDivElement;
let root: Root;
let scopes: { ids: string[]; account: string; signal?: AbortSignal }[];
let history: () => Promise<HistoryReply>;
let requests: number;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.resetAllMocks();
  admin.id = "qa-admin-a";
  scopes = [];
  requests = 0;
  history = async () => ({ data: [], error: null });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  api.from.mockImplementation((table: string) => {
    if (table === "account_deletion_requests") return {
      select: () => ({ order: () => ({ limit: async () => { requests++; return { data: [first, second], error: null }; } }) }),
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

describe("Classic administrator account deletion history", () => {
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
    api.update.mockReturnValue({ eq: async () => ({ error: null }) });
    api.insert.mockImplementation(async () => {
      history = async () => ({ data: [past], error: null });
      return { error: null };
    });
    await open();
    await click(row(first), /Afficher l'historique/);
    expect(row(first)).toHaveTextContent(noEvents);
    await click(row(first), "Complétée");
    expect(row(first)).toHaveTextContent(past.note);
    expect(scopes.map(scope => scope.ids)).toEqual([[first.id], [first.id]]);
    expect(api.update).toHaveBeenCalledOnce();
    expect(api.insert).toHaveBeenCalledOnce();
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
