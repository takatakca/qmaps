import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnedTransferQueue from "@/components/account/OwnedTransferQueue";
import OwnedWorkspace from "@/pages/OwnedWorkspace";

const base = "/api/v1/browser/console/owner-transfers";
const admin = "381a0000-0000-4000-8000-000000000001";
const otherAdmin = "381a0000-0000-4000-8000-000000000002";
const queue = base + "?account=" + admin;
const firstPage = base + "/page?account=" + admin;
const cursor = "curseur-page_2";
const secondPage = firstPage + "&after=" + cursor;
const row = {
  id: "381a0000-0000-4000-8000-000000000010", placeId: "381a0000-0000-4000-8000-000000000011",
  currentOwnerId: "381a0000-0000-4000-8000-000000000012", requestedOwnerId: "381a0000-0000-4000-8000-000000000013",
  placeName: "Premier commerce", reason: null, createdAt: "2026-12-10T14:20:30Z", approvalAvailable: true,
};
const next = { ...row, id: "381a0000-0000-4000-8000-000000000020", placeId: "381a0000-0000-4000-8000-000000000021", placeName: "Second commerce" };
const { id, placeId, currentOwnerId, requestedOwnerId } = row;
const parties = { placeId, currentOwnerId, requestedOwnerId };
const pending = { id, ...parties, status: "pending", decidedByViewer: false, decidedAt: null, note: null, attributionConfirmed: false };
const exact = base + "/" + id + "?account=" + admin;
const approve = base + "/" + id + "/approve?account=" + admin;
const reject = base + "/" + id + "/reject?account=" + admin;
const stale = "La demande ou le propriétaire a changé.";
const confirmed = "Transfert approuvé et attribution confirmée.";
const approved = { ...pending, status: "approved", decidedByViewer: true,
  decidedAt: "2026-12-10T15:00:00Z", attributionConfirmed: true };
const examine = "Examiner le transfert";
const reread = "Relire le reçu du transfert";
let host: HTMLDivElement;
let root: Root;
let cache: QueryClient;

const item = (name: string) => [...host.querySelectorAll("li")].find(node => node.querySelector("a")?.textContent === name) ?? null;
const button = (label: string, inArea: ParentNode | null = host) => [...inArea?.querySelectorAll("button") ?? []]
  .find(candidate => candidate.textContent?.trim() === label);
const responseError = (status: number, error: string) => Response.json({ error }, { status });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  cache = new QueryClient();
  notifyManager.setNotifyFunction(callback => { act(callback); });
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  cache.clear();
  notifyManager.setNotifyFunction(callback => callback());
  vi.unstubAllGlobals();
});

async function mount(viewer = admin, pagingAvailable = false, onVerifySession = vi.fn()) {
  await act(async () => root.render(<QueryClientProvider client={cache}><MemoryRouter
    future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <OwnedTransferQueue userId={viewer} onVerifySession={onVerifySession} pagingAvailable={pagingAvailable} />
  </MemoryRouter></QueryClientProvider>));
}
async function mountWorkspace() {
  await act(async () => root.render(<QueryClientProvider client={cache}><MemoryRouter initialEntries={["/console"]}
    future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><Routes>
    <Route path="/console" element={<OwnedWorkspace />} />
    <Route path="/compte" element={<OwnedWorkspace />} />
  </Routes></MemoryRouter></QueryClientProvider>));
}
function serve(send: (url: string, options: RequestInit) => Response | Promise<Response>) {
  const request = vi.fn(async (url: string, options: RequestInit) => send(url, options));
  vi.stubGlobal("fetch", request);
  return {
    request,
    reads: () => request.mock.calls.filter(([, options]) => (options.method ?? "GET") === "GET").map(([url]) => url),
    writes: () => request.mock.calls.filter(([, options]) => (options.method ?? "GET") !== "GET").map(([url]) => url),
  };
}

async function click(label: string, listingName = row.placeName) {
  const get = () => button(label, item(listingName));
  await vi.waitFor(() => expect(get(), label).toBeEnabled());
  await act(async () => get()!.click());
}
async function clickQueueButton(label: string) {
  await vi.waitFor(() => expect(button(label), label).toBeEnabled());
  await act(async () => button(label)!.click());
}
async function confirmDecision(label: string) {
  const consent = item(row.placeName)!.querySelector<HTMLInputElement>('input[type="checkbox"]');
  await act(async () => consent!.click());
  await click(label);
}
async function approveFirst() {
  await click(examine);
  await click("Approuver le transfert");
  await confirmDecision("Confirmer le transfert");
}

describe("confirmation de la version examinée du transfert", () => {
  const checkbox = () => host.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
  const refresh = async () => {
    await act(async () => {
      await cache.invalidateQueries();
      // Let React receive the queue result before checking the review.
      await new Promise<void>(resolve => notifyManager.schedule(resolve));
    });
    expect(button("Annuler l’examen")).toBeEnabled();
  };

  it.each([
    ["approbation", true, approve, "Approuver le transfert", "Confirmer le transfert"],
    ["refus", false, reject, "Refuser le transfert", "Confirmer le refus du transfert"],
  ] as const)("associe la version relue à la décision (%s) et réinitialise l’examen après un conflit", async (_, paged, action, choose, submit) => {
    const list = paged ? firstPage : queue;
    let reviewVersion = "a".repeat(64);
    const { request, reads, writes } = serve((url, options) => {
      if (url === list) {
        const items = [{ ...row, reviewVersion }];
        return Response.json(paged ? { items, nextCursor: null } : items);
      }
      if (url === action && options.method === "POST") return responseError(409, stale);
      throw new Error("Requête inattendue");
    });
    await mount(admin, paged);
    await click(examine);
    await click(choose);
    await act(async () => checkbox().click());
    expect(button(submit)).toBeEnabled();
    reviewVersion = "b".repeat(64);
    await refresh();
    expect(checkbox()).not.toBeChecked();
    expect(button(submit)).toBeDisabled();
    await confirmDecision(submit);
    await vi.waitFor(() => expect(button(examine)).toBeEnabled());
    expect(host).toHaveTextContent(stale);
    expect(checkbox()).toBeNull();
    expect(reads()).toEqual([list, list, list]);
    expect(writes()).toEqual([action]);
    const post = request.mock.calls.find(([url]) => url === action)!;
    expect(JSON.parse(String(post[1].body))).toEqual({ confirmed: true, note: null, expected: { ...parties, reviewVersion } });
  });

  it.each([null, 42, "A".repeat(64), "g".repeat(64), "a".repeat(63), "a".repeat(64) + "\n"])(
    "refuse toute la file si une version fournie est invalide (%j)", async reviewVersion => {
      const { writes } = serve(() => Response.json([row, { ...next, reviewVersion }]));
      await mount();
      await vi.waitFor(() => expect(host).toHaveTextContent("Impossible de vérifier la file des transferts."));
      expect(button(examine)).toBeUndefined();
      expect(writes()).toEqual([]);
    },
  );

  it.each([
    ["nom", { placeName: "Nouveau commerce" }, "approve"],
    ["motif", { reason: "Demande corrigée" }, "reject"],
    ["date", { createdAt: "2026-12-11T12:00:00Z" }, "approve"],
    ["masquage", { approvalAvailable: false }, "approve"],
  ] as const)("demande une nouvelle confirmation après changement de %s", async (_, change, operation) => {
    const accepting = operation === "approve";
    const submit = accepting ? "Confirmer le transfert" : "Confirmer le refus du transfert";
    let current: Omit<typeof row, "reason"> & { reason: string | null } = row;
    const { writes } = serve(url => {
      if (url === firstPage) return Response.json({ items: [current], nextCursor: null });
      throw new Error("Envoi inattendu");
    });
    await mount(admin, true);
    await click(examine);
    await click(accepting ? "Approuver le transfert" : "Refuser le transfert");
    await act(async () => checkbox().click());
    await refresh();
    expect(checkbox()).toBeChecked();
    expect(button(submit)).toBeEnabled();

    current = { ...row, ...change };
    await refresh();
    expect(checkbox()).not.toBeChecked();
    expect(button(submit)).toBeDisabled();
    current = row;
    await refresh();
    expect(checkbox()).not.toBeChecked();
    expect(button(submit)).toBeDisabled();
    await act(async () => checkbox().click());
    expect(button(submit)).toBeEnabled();
    expect(writes()).toEqual([]);
  });

  it("ferme l’examen si la demande quitte la file, même si elle revient ensuite", async () => {
    let present = true;
    const { writes } = serve(url => {
      if (url === queue) return Response.json(present ? [row] : []);
      throw new Error("Envoi inattendu");
    });
    await mount();
    await click(examine);
    await click("Approuver le transfert");
    await act(async () => checkbox().click());
    present = false;
    await act(async () => { await cache.invalidateQueries(); });
    await vi.waitFor(() => expect(host).toHaveTextContent("Aucun transfert en attente."));
    present = true;
    await act(async () => { await cache.invalidateQueries(); });
    await vi.waitFor(() => expect(item(row.placeName)).toBeInTheDocument());
    expect(button(examine)).toBeEnabled();
    expect(checkbox()).toBeNull();
    expect(writes()).toEqual([]);
  });
});

describe("pagination des transferts dans la console autonome", () => {
  const previous = "Page précédente";
  const following = "Page suivante";

  it("uses the advertised page route, clears the previous review and can return from a failed second page", async () => {
    let secondPageAvailable = false;
    const { reads, writes } = serve((url, options) => {
      if (url === "/api/v1/browser/me") return Response.json({ id: admin, handle: "qa-admin", roles: ["admin"] });
      if (url === `/api/v1/browser/console?account=${admin}`) return Response.json({
        places: 2, accounts: 4, media: 0, database: "PostgreSQL",
        owner_transfers_available: true, owner_transfer_paging_available: true,
      });
      if (url === firstPage) return Response.json({ items: [row], nextCursor: cursor });
      if (url === secondPage) return secondPageAvailable
        ? Response.json({ items: [next], nextCursor: null }) : responseError(503, "Page temporairement indisponible");
      if (url === queue) throw new Error("Unexpected legacy transfer read");
      if (options.method === "GET") return Response.json([]);
      throw new Error("Unexpected synthetic HTTP request");
    });
    await mountWorkspace();
    await click(examine);
    await click("Approuver le transfert");
    await act(async () => item(row.placeName)!.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    expect(button("Confirmer le transfert", item(row.placeName))).toBeEnabled();

    await clickQueueButton(following);
    await vi.waitFor(() => expect(host).toHaveTextContent("Impossible de vérifier la file des transferts."));
    expect(item(row.placeName)).toBeNull();
    expect(button("Confirmer le transfert")).toBeUndefined();
    await clickQueueButton(previous);
    await vi.waitFor(() => expect(button(examine, item(row.placeName))).toBeEnabled());
    expect(button("Confirmer le transfert")).toBeUndefined();

    await clickQueueButton(following);
    await vi.waitFor(() => expect(button("Réessayer de charger les transferts")).toBeEnabled());
    secondPageAvailable = true;
    await clickQueueButton("Réessayer de charger les transferts");
    await vi.waitFor(() => expect(button(examine, item(next.placeName))).toBeEnabled());
    expect(item(row.placeName)).toBeNull();
    expect(button(following)).toBeDisabled();
    await clickQueueButton(previous);
    await vi.waitFor(() => expect(button(examine, item(row.placeName))).toBeEnabled());
    expect(reads().filter(url => url.startsWith(base))).toEqual([firstPage, secondPage, firstPage, secondPage, secondPage, firstPage]);
    expect(writes()).toEqual([]);
  });

  it("recovers the same page after a stalled transfer request", async () => {
    let finishLate: ((response: Response) => void) | undefined;
    const readPage = vi.fn(async () => Response.json({ items: [next], nextCursor: null })).mockImplementationOnce(() =>
      new Promise<Response>(resolve => { finishLate = resolve; }));
    const { reads, writes } = serve(url => {
      if (url === firstPage) return Response.json({ items: [row], nextCursor: cursor });
      if (url === secondPage) return readPage();
      throw new Error("Unexpected synthetic HTTP request");
    });
    await mount(admin, true);
    await vi.waitFor(() => expect(button(following)).toBeEnabled());
    vi.useFakeTimers();
    try {
      await act(async () => button(following)!.click());
      expect(host).toHaveTextContent("Chargement des transferts…");
      await act(async () => vi.advanceTimersByTimeAsync(8_100));
      expect(button("Réessayer de charger les transferts")).toBeEnabled();
      expect(reads()).toEqual([firstPage, secondPage]);

      await act(async () => button("Réessayer de charger les transferts")!.click());
      await act(async () => vi.advanceTimersByTimeAsync(50));
      expect(item(next.placeName)).toBeInTheDocument();
      await act(async () => {
        finishLate?.(Response.json({ items: [], nextCursor: null }));
        await vi.advanceTimersByTimeAsync(50);
      });
      expect(item(next.placeName)).toBeInTheDocument();
      expect(reads()).toEqual([firstPage, secondPage, secondPage]);
      expect(writes()).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([undefined, false])("keeps the original queue when the paging capability is %s", async capability => {
    const { reads, writes } = serve((url, options) => {
      if (url === "/api/v1/browser/me") return Response.json({ id: admin, handle: "qa-admin", roles: ["admin"] });
      if (url === `/api/v1/browser/console?account=${admin}`) return Response.json({
        places: 2, accounts: 4, media: 0, database: "PostgreSQL",
        owner_transfers_available: true, owner_transfer_paging_available: capability,
      });
      if (url === queue) return Response.json([row, next]);
      if (url.startsWith(base)) throw new Error("Unexpected paginated transfer read");
      if (options.method === "GET") return Response.json([]);
      throw new Error("Unexpected synthetic HTTP request");
    });
    await mountWorkspace();
    await vi.waitFor(() => expect(button(examine, item(next.placeName))).toBeEnabled());
    expect(button(previous)).toBeUndefined();
    expect(button(following)).toBeUndefined();
    expect(reads().filter(url => url.startsWith(base))).toEqual([queue]);
    expect(writes()).toEqual([]);
  });

  it.each([
    { operation: "approve", code: "transfer_decision_conflict", status: 409 },
    { operation: "reject", code: "transfer_decision_conflict", status: 409 },
    { operation: "approve", code: "transfer_decision_not_attempted" },
    { operation: "reject", code: "transfer_decision_not_attempted" },
    { operation: "approve", code: "transfer_decision_rolled_back" },
    { operation: "reject", code: "transfer_decision_rolled_back" },
  ])("renouvelle l’accord sur la même page après $code ($operation)", async ({ operation, code, status = 503 }) => {
    const action = operation === "approve" ? "Approuver le transfert" : "Refuser le transfert";
    const confirm = operation === "approve" ? "Confirmer le transfert" : "Confirmer le refus du transfert";
    const path = operation === "approve" ? approve : reject;
    const error = status === 409 ? "Dossier modifié depuis votre lecture." :
      "Décision indisponible. Vérifiez à nouveau le transfert avant de confirmer.";
    const before = "a".repeat(64), after = "b".repeat(64);
    const sent: unknown[] = [];
    const { reads, writes } = serve((url, options) => {
      if (url === firstPage) return Response.json({ items: [next], nextCursor: cursor });
      if (url === secondPage) return Response.json({
        items: sent.length === 2 ? [] : [{ ...row, reviewVersion: sent.length ? after : before }], nextCursor: null,
      });
      if (url === path && options.method === "POST") {
        sent.push(JSON.parse(String(options.body)));
        if (sent.length === 1) return Response.json({ code, error }, { status });
        return Response.json(operation === "approve" ? approved : { ...approved, status: "rejected", attributionConfirmed: false });
      }
      throw new Error("Unexpected synthetic HTTP request");
    });
    await mount(admin, true);
    await clickQueueButton(following);
    await click(examine);
    await click(action);
    await confirmDecision(confirm);
    await vi.waitFor(() => expect(button(examine, item(row.placeName))).toBeEnabled());
    expect(host).toHaveTextContent(error);
    expect(button(reread)).toBeUndefined();
    expect(reads()).toEqual([firstPage, secondPage, secondPage]);
    expect(writes()).toEqual([path]);
    await click(examine);
    await click(action);
    expect(button(confirm)).toBeDisabled();
    await confirmDecision(confirm);
    await vi.waitFor(() => expect(host).toHaveTextContent(operation === "approve" ? confirmed : "Refus du transfert confirmé."));
    expect(writes()).toEqual([path, path]);
    expect(sent).toEqual([before, after].map(reviewVersion => ({
      confirmed: true, note: null, expected: { ...parties, reviewVersion },
    })));
  });

  it.each([
    { http: 409, payload: { error: stale, status: "approved" } },
    { http: 409, payload: { error: stale, code: "transfer_creation_conflict" } },
    { http: 409, payload: { error: stale, code: "transfer_decision_conflict", id } },
    { http: 409, payload: { code: "transfer_decision_conflict" } },
    { http: 503, payload: { error: stale, code: "transfer_decision_conflict" } },
    { http: 503, payload: { code: "transfer_creation_rolled_back", error: "Autre opération" } },
    { http: 503, payload: { code: "transfer_decision_rolled_back", error: "Réponse contradictoire", status: "approved" } },
    { http: 503, payload: { code: "claim_decision_not_attempted", error: "Autre opération" } },
    { http: 503, payload: { code: "transfer_decision_not_attempted", error: "Réponse contradictoire", status: "approved" } },
    { http: 503, payload: { code: "transfer_decision_not_attempted" } },
  ])("conserve le reçu après un refus ambigu de transfert (%j)", async ({ http, payload }) => {
    const { reads, writes } = serve((url, options) => {
      if (url === queue) return Response.json([row]);
      if (url === approve && options.method === "POST") return Response.json(payload, { status: http });
      if (url === exact) return responseError(503, "Reçu du transfert temporairement indisponible");
      throw new Error("Unexpected synthetic HTTP request");
    });
    await mount();
    await approveFirst();
    await vi.waitFor(() => expect(button(reread)).toBeEnabled());
    expect(button(examine, item(row.placeName))).toBeDisabled();
    expect(reads()).toEqual([queue, exact]);
    expect(writes()).toEqual([approve]);
  });

  it("locks page navigation until the exact receipt of a second-page decision is confirmed", async () => {
    const exactSecond = base + "/" + next.id + "?account=" + admin;
    const approveSecond = base + "/" + next.id + "/approve?account=" + admin;
    const { reads, writes } = serve((url, options) => {
      if (url === firstPage) return Response.json({ items: [row], nextCursor: cursor });
      if (url === secondPage) return Response.json({ items: writes().length ? [] : [next], nextCursor: null });
      if (url === approveSecond && options.method === "POST") return responseError(503, "Réponse de recette non confirmée");
      if (url === exactSecond) {
        return reads().filter(path => path === exactSecond).length < 2
          ? responseError(503, "Reçu temporairement indisponible") : Response.json({ ...approved, id: next.id, placeId: next.placeId });
      }
      throw new Error("Unexpected synthetic HTTP request");
    });
    await mount(admin, true);
    await clickQueueButton(following);
    await click(examine, next.placeName);
    await click("Approuver le transfert", next.placeName);
    await act(async () => item(next.placeName)!.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    await click("Confirmer le transfert", next.placeName);
    await vi.waitFor(() => expect(button(reread)).toBeEnabled());
    expect(button(previous)).toBeDisabled();
    expect(button(examine, item(next.placeName))).toBeDisabled();
    await clickQueueButton(reread);
    await vi.waitFor(() => {
      expect(host).toHaveTextContent(confirmed);
      expect(item(next.placeName)).toBeNull();
    });
    await clickQueueButton(previous);
    await vi.waitFor(() => expect(button(examine, item(row.placeName))).toBeEnabled());
    expect(reads()).toEqual([firstPage, secondPage, exactSecond, exactSecond, secondPage, firstPage]);
    expect(writes()).toEqual([approveSecond]);
  });

  it("requires explicit account reverification after the second-page read is refused", async () => {
    const onVerifySession = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const { reads, writes } = serve(url => {
      if (url === firstPage) return Response.json({ items: [row], nextCursor: cursor });
      if (url === secondPage) return onVerifySession.mock.calls.length === 2
        ? Response.json({ items: [next], nextCursor: null }) : responseError(409, "Session modifiée");
      throw new Error("Unexpected synthetic HTTP request");
    });
    await mount(admin, true, onVerifySession);
    await clickQueueButton(following);
    await vi.waitFor(() => expect(host).toHaveTextContent("Session modifiée"));
    expect(item(row.placeName)).toBeNull();
    expect(button(previous)).toBeUndefined();
    await clickQueueButton("Vérifier ma connexion");
    expect(reads()).toEqual([firstPage, secondPage]);
    expect(button(previous)).toBeUndefined();
    await clickQueueButton("Vérifier ma connexion");
    await vi.waitFor(() => expect(button(examine, item(next.placeName))).toBeEnabled());
    expect(reads()).toEqual([firstPage, secondPage, secondPage]);
    expect(writes()).toEqual([]);
  });
});

describe("reprise des décisions de transfert dans la console autonome", () => {

  function typeDecisionNote(note: string) {
    const field = item(row.placeName)!.querySelector("textarea")!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, note);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  }

  it.each([
    ["caractère supplémentaire", "é".repeat(499) + "🚧"],
    ["espaces aux extrémités", "  " + "é".repeat(500) + "  "],
    ["500 caractères supplémentaires avec espaces", "  " + "🚧".repeat(500) + "  "],
  ])("confirme la note de 500 caractères (%s) sans la modifier", async (_scenario, note) => {
    const normalized = note.trim();
    let dismissed = false;
    const { reads, writes } = serve((url, options) => {
      if (url === queue) return Response.json(dismissed ? [] : [row]);
      if (url === reject && options.method === "POST") {
        expect(JSON.parse(String(options.body))).toEqual({ confirmed: true, note: normalized, expected: parties });
        dismissed = true;
        return Response.json({ ...pending, status: "rejected", decidedAt: "2026-12-10T15:00:00Z",
          decidedByViewer: true, note: normalized });
      }
      throw new Error("Unexpected synthetic HTTP request");
    });
    await mount();
    await click(examine);
    await click("Refuser le transfert");
    await act(async () => typeDecisionNote(note));
    await act(async () => item(row.placeName)!.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    expect(button("Confirmer le refus du transfert")).toBeEnabled();
    expect(item(row.placeName)!.querySelector("textarea")).not.toHaveAttribute("maxlength");
    await click("Confirmer le refus du transfert");
    await vi.waitFor(() => expect(host).toHaveTextContent("Refus du transfert confirmé."));
    expect(reads()).toEqual([queue, queue]);
    expect(writes()).toEqual([reject]);
  });

  it.each(["é".repeat(501), "Une ligne\nUne deuxième ligne"])("bloque une note trop longue ou multilignes sans envoyer de décision", async note => {
    const { reads, writes } = serve(url => {
      if (url === queue) return Response.json([row]);
      throw new Error("Unexpected synthetic HTTP request");
    });
    await mount();
    await click(examine);
    await click("Refuser le transfert");
    await act(async () => typeDecisionNote(note));
    await act(async () => item(row.placeName)!.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    expect(button("Confirmer le refus du transfert")).toBeDisabled();
    expect(host).toHaveTextContent("La note doit être sur une seule ligne et compter au plus 500 caractères.");
    expect(reads()).toEqual([queue]);
    expect(writes()).toEqual([]);
  });

  const conflict = "Le transfert ne peut pas être enregistré dans cet état.";
  const unavailable = "Création indisponible. Vérifiez à nouveau le transfert avant de confirmer.";
  it.each([
    { status: 409, failure: { code: "transfer_creation_conflict", error: "Fiche déjà transférée." }, retry: true },
    { status: 409, failure: { error: conflict }, retry: true },
    { status: 409, failure: { error: conflict, id }, retry: false },
    { status: 409, failure: { code: "transfer_decision_conflict", error: conflict }, retry: false },
    { status: 409, failure: { code: "transfer_creation_conflict", error: conflict, id }, retry: false },
    { failure: { code: "transfer_creation_conflict", error: conflict }, retry: false },
    { failure: { code: "transfer_creation_not_attempted", error: unavailable }, retry: true },
    { failure: { code: "transfer_creation_rolled_back", error: unavailable }, retry: true },
    { failure: { code: "transfer_decision_rolled_back", error: unavailable }, retry: false },
    { failure: { code: "transfer_creation_rolled_back", error: unavailable, id }, retry: false },
    { failure: { code: "transfer_decision_not_attempted", error: unavailable }, retry: false },
    { failure: { code: "transfer_creation_not_attempted", error: unavailable, id }, retry: false },
    { failure: { error: unavailable }, retry: false },
  ])("allows a new creation review only for a confirmed refusal or rollback ($failure)", async ({ failure, retry, status = 503 }) => {
    let receiptPath = "";
    const { reads, writes } = serve((url, options) => {
      if (url === "/api/v1/browser/me") return Response.json({ id: admin, handle: "qa-admin", roles: ["admin"] });
      if (url.startsWith("/api/v1/browser/console?account=")) return Response.json({ places: 2, accounts: 4,
        media: 0, database: "PostgreSQL", owner_transfers_available: true, owner_transfer_create_available: true, owner_transfer_paging_available: true });
      if (url === firstPage) return Response.json({ items: receiptPath ? [row] : [], nextCursor: null });
      if (url === queue && options.method === "POST") {
        const { requestId } = JSON.parse(String(options.body));
        receiptPath = `${base}/requests/${requestId}?account=${admin}`;
        return Response.json(failure, { status });
      }
      if (url === receiptPath) return responseError(503, "Reçu temporairement indisponible");
      if (options.method === "GET") return Response.json([]);
      throw new Error("Unexpected synthetic HTTP request");
    });
    await mountWorkspace();
    await submitCreation();
    if (retry) {
      await vi.waitFor(() => expect(host).toHaveTextContent(failure.error));
      if (status === 409) {
        await vi.waitFor(() => expect(button(examine, item(row.placeName))).toBeEnabled());
        expect(host).not.toHaveTextContent("Aucun transfert en attente.");
        expect(host).not.toHaveTextContent("La demande de transfert a été créée.");
      }
      expect(button("Relire le reçu de création")).toBeUndefined();
      for (const [name, value] of Object.entries(parties))
        expect(host.querySelector(`input[name="${name}"]`)).toHaveValue(value);
      await clickQueueButton("Examiner la nouvelle demande");
      expect(button("Créer la demande en attente")).toBeDisabled();
    } else {
      await vi.waitFor(() => expect(button("Relire le reçu de création")).toBeEnabled());
      expect(button("Examiner la nouvelle demande")).toBeUndefined();
      expect(host).not.toHaveTextContent("Aucun transfert en attente.");
    }
    expect(reads().filter(url => url.includes("/owner-transfers/requests/"))).toEqual(retry ? [] : [receiptPath]);
    expect(reads().filter(url => url === firstPage)).toHaveLength(retry && status === 409 ? 2 : 1);
    expect(writes()).toEqual([queue]);
  });

  it("refreshes a definitive 409 and permits an explicit rejection without repeating the approval", async () => {
    let available = true;
    let rejected = false;
    const { reads, writes } = serve((url, options) => {
      if (url === queue) return Response.json(rejected ? [next] : [{ ...row, approvalAvailable: available }, next]);
      if (url === exact) return Response.json(pending);
      if (url === approve && options.method === "POST") {
        expect(JSON.parse(String(options.body))).toEqual({ confirmed: true, note: null, expected: parties });
        available = false;
        return responseError(409, stale);
      }
      if (url === reject && options.method === "POST") {
        rejected = true;
        return Response.json({ ...pending, status: "rejected", decidedAt: "2026-12-10T15:00:00Z", decidedByViewer: true });
      }
      throw new Error("Unexpected synthetic HTTP request");
    });
    await mount();
    await approveFirst();
    await vi.waitFor(() => expect(host).toHaveTextContent(stale));
    expect(host).not.toHaveTextContent(confirmed);
    expect(button(reread)).toBeUndefined();
    expect(reads()).toEqual([queue, queue]);
    expect(writes()).toEqual([approve]);

    await click(examine);
    expect(button("Approuver le transfert", item(row.placeName))).toBeDisabled();
    expect(item(row.placeName)).toHaveTextContent("Le transfert ne peut pas être approuvé dans l’état actuel.");
    await click("Refuser le transfert");
    expect(writes()).toEqual([approve]);
    await confirmDecision("Confirmer le refus du transfert");
    await vi.waitFor(() => {
      expect(host).toHaveTextContent("Refus du transfert confirmé.");
      expect(item(row.placeName)).toBeNull();
      expect(button(examine, item(next.placeName))).toBeEnabled();
    });
    expect(writes()).toEqual([approve, reject]);
    expect(reads()).toEqual([queue, queue, queue]);
  });

  it.each([409, 503])("preserves an ambiguous decision and blocks any other send after HTTP %s", async status => {
    const { reads, writes } = serve((url, options) => {
      if (url === queue) return Response.json([row, next]);
      if (url === approve && options.method === "POST") return responseError(status, "Réponse de recette non confirmée");
      if (url === exact) return Response.json(pending);
      throw new Error("Unexpected synthetic HTTP request");
    });
    await mount();
    await approveFirst();
    await vi.waitFor(() => expect(button(reread)).toBeEnabled());
    expect(button(examine, item(row.placeName))).toBeDisabled();
    expect(button(examine, item(next.placeName))).toBeDisabled();
    await act(async () => button(examine, item(next.placeName))!.click());
    await act(async () => button(reread)!.click());
    await vi.waitFor(() => expect(button(reread)).toBeEnabled());
    expect(reads()).toEqual([queue, exact, exact]);
    expect(writes()).toEqual([approve]);
    expect(host).not.toHaveTextContent(confirmed);
  });

  async function submitCreation() {
    await clickQueueButton("Préparer un transfert");
    await act(async () => {
      for (const [name, value] of Object.entries(parties)) {
        const input = host.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }
    });
    await clickQueueButton("Examiner la nouvelle demande");
    await act(async () => host.querySelector<HTMLInputElement>('[aria-label="Préparer une demande de transfert"] input[type="checkbox"]')!.click());
    await clickQueueButton("Créer la demande en attente");
  }

  it("keeps receipt recovery available when new transfers are disabled on return to the console", async () => {
    let requestId = "";
    let receiptPath = "";
    let receiptReads = 0;
    const { reads, writes } = serve((url, options) => {
      if (url === "/api/v1/browser/me") return Response.json({ id: admin, handle: "qa-admin", roles: ["admin"] });
      if (url === `/api/v1/browser/console?account=${admin}`) return Response.json({
        places: 2, accounts: 3, media: 0, database: "PostgreSQL",
        owner_transfers_available: true, owner_transfer_create_available: !requestId,
      });
      if (url === queue && options.method === "POST") {
        requestId = JSON.parse(String(options.body)).requestId;
        receiptPath = `${base}/requests/${requestId}?account=${admin}`;
        return responseError(503, "Réponse perdue");
      }
      if (url === receiptPath) return ++receiptReads === 1 ? responseError(503, "Lecture indisponible")
        : Response.json({ ...parties, id, requestId, reason: null, createdAt: row.createdAt });
      if (url === queue) return Response.json(requestId ? [row] : []);
      if (options.method === "GET") return Response.json([]);
      throw new Error("Unexpected synthetic HTTP request");
    });
    await mountWorkspace();
    await submitCreation();
    const recover = "Relire le reçu de création";
    await vi.waitFor(() => expect(button(recover)).toBeEnabled());
    expect(host).not.toHaveTextContent("Aucun transfert en attente.");

    await act(async () => host.querySelector<HTMLAnchorElement>('header a[href="/compte"]')!.click());
    await vi.waitFor(() => expect(host.querySelector("h1")).toHaveTextContent("Mon espace QMAPS"));
    await act(async () => host.querySelector<HTMLAnchorElement>('header a[href="/console"]')!.click());
    await vi.waitFor(() => expect(item(row.placeName)).toBeInTheDocument());
    expect(host).not.toHaveTextContent("La demande de transfert a été créée.");
    await clickQueueButton(recover);
    await vi.waitFor(() => expect(host).toHaveTextContent("La demande de transfert a été créée."));
    expect(button("Préparer un transfert")).toBeUndefined();
    expect(reads().filter(url => url.includes("/requests/"))).toEqual([receiptPath, receiptPath]);
    expect(writes()).toEqual([queue]);
  });

  it("reads back the registered decision after a stalled transfer request", async () => {
    let committed = false;
    let finishLate: ((response: Response) => void) | undefined;
    const { request, writes } = serve((url, options) => {
      if (url === queue) return Response.json(committed ? [next] : [row, next]);
      if (url === approve && options.method === "POST") {
        committed = true;
        return new Promise<Response>(resolve => { finishLate = resolve; });
      }
      if (url === exact && committed) return Response.json(approved);
      throw new Error("Unexpected synthetic HTTP request");
    });
    await mount();
    await click(examine);
    await click("Approuver le transfert");
    vi.useFakeTimers();
    try {
      await confirmDecision("Confirmer le transfert");
      expect(button(reread)).toBeDisabled();
      expect(request.mock.calls.map(([url]) => url)).toEqual([queue, approve]);
      await act(async () => vi.advanceTimersByTimeAsync(8_100));
      expect(host).toHaveTextContent(confirmed);
      expect(item(next.placeName)).toBeInTheDocument();
      await act(async () => finishLate?.(Response.json(approved)));
      expect(host).toHaveTextContent(confirmed);
      expect(request.mock.calls.map(([url]) => url)).toEqual([queue, approve, exact, queue]);
      expect(writes()).toEqual([approve]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("reenables the exact receipt after a stalled transfer request", async () => {
    let committed = false;
    let finishLate: ((response: Response) => void) | undefined;
    const readReceipt = vi.fn(async () => Response.json(approved)).mockImplementationOnce(() =>
      new Promise<Response>(resolve => { finishLate = resolve; }));
    const { request, writes } = serve((url, options) => {
      if (url === queue) return Response.json(committed ? [next] : [row, next]);
      if (url === approve && options.method === "POST") {
        committed = true;
        return responseError(503, "Réponse de recette non confirmée");
      }
      if (url === exact && committed) return readReceipt();
      throw new Error("Unexpected synthetic HTTP request");
    });
    await mount();
    await click(examine);
    await click("Approuver le transfert");
    vi.useFakeTimers();
    try {
      await confirmDecision("Confirmer le transfert");
      expect(button(reread)).toBeDisabled();
      await act(async () => vi.advanceTimersByTimeAsync(8_100));
      expect(button(reread)).toBeEnabled();
      expect(button(examine, item(next.placeName))).toBeDisabled();
      expect(request.mock.calls.map(([url]) => url)).toEqual([queue, approve, exact]);

      await act(async () => button(reread)!.click());
      expect(host).toHaveTextContent(confirmed);
      await act(async () => finishLate?.(Response.json({ ...approved, attributionConfirmed: false })));
      expect(host).toHaveTextContent(confirmed);
      expect(request.mock.calls.map(([url]) => url)).toEqual([queue, approve, exact, exact, queue]);
      expect(writes()).toEqual([approve]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the pending receipt available when the public listing is opened", async () => {
    const { writes } = serve((url, options) => {
      if (url === queue) return Response.json([row]);
      if (url === approve && options.method === "POST") return responseError(503, "Réponse de recette non confirmée");
      if (url === exact) return responseError(503, "Reçu temporairement indisponible");
      throw new Error("Unexpected synthetic HTTP request");
    });
    await mount();
    await vi.waitFor(() => expect(item(row.placeName)?.querySelector("a")).toBeInTheDocument());
    expect(item(row.placeName)?.querySelector("a")).not.toHaveAttribute("target");
    await approveFirst();
    await vi.waitFor(() => expect(button(reread)).toBeEnabled());
    const listing = item(row.placeName)?.querySelector("a");
    expect(listing).toHaveAttribute("href", `/business/${placeId}?annuaire=qmaps`);
    expect(listing).toHaveAttribute("target", "_blank");
    expect(listing).toHaveAttribute("rel", "noopener");
    expect(listing).toHaveAccessibleName(`${row.placeName} (nouvel onglet)`);
    expect(writes()).toEqual([approve]);
  });

  it.each([false, true])("reopens the exact receipt after navigating away, with first read still in flight: %s", async held => {
    let committed = false;
    let readsOfReceipt = 0;
    let firstSignal: AbortSignal | null | undefined;
    let finishFirst!: (value: Response) => void;
    const firstRead = new Promise<Response>(resolve => { finishFirst = resolve; });
    const { reads, writes } = serve((url, options) => {
      if (url === "/api/v1/browser/me") return Response.json({ id: admin, handle: "qa-admin", roles: ["admin"] });
      if (url === `/api/v1/browser/console?account=${admin}`)
        return Response.json({ places: 2, accounts: 4, media: 0, database: "PostgreSQL", owner_transfers_available: true });
      if (url === queue) return Response.json(committed ? [next] : [row, next]);
      if (url === approve && options.method === "POST") {
        committed = true;
        return responseError(503, "Réponse de recette non confirmée");
      }
      if (url === exact) {
        if (++readsOfReceipt > 1) return Response.json(approved);
        firstSignal = options.signal;
        return held ? firstRead : responseError(503, "Reçu temporairement indisponible");
      }
      if (options.method === "GET") return Response.json([]);
      throw new Error("Unexpected synthetic HTTP request");
    });
    await mountWorkspace();
    await approveFirst();
    await vi.waitFor(() => {
      expect(readsOfReceipt).toBe(1);
      if (held) expect(button(reread)).toBeDisabled();
      else expect(button(reread)).toBeEnabled();
    });

    await act(async () => host.querySelector<HTMLAnchorElement>('header a[href="/compte"]')!.click());
    await vi.waitFor(() => expect(host.querySelector("h1")).toHaveTextContent("Mon espace QMAPS"));
    expect(button(reread)).toBeUndefined();
    await act(async () => host.querySelector<HTMLAnchorElement>('header a[href="/console"]')!.click());
    await vi.waitFor(() => expect(item(next.placeName)).toBeInTheDocument());
    expect(button(reread)).toBeEnabled();
    expect(button(examine, item(next.placeName))).toBeDisabled();
    expect(item(row.placeName)).toBeNull();
    expect(reads().filter(url => url === exact)).toEqual([exact]);
    if (held) {
      expect(firstSignal?.aborted).toBe(true);
      await act(async () => { finishFirst(Response.json(approved)); await firstRead; });
      expect(button(reread)).toBeEnabled();
      expect(host).not.toHaveTextContent(confirmed);
    }

    await act(async () => button(reread)!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent(confirmed));
    expect(button(examine, item(next.placeName))).toBeEnabled();
    expect(button(reread)).toBeUndefined();
    expect(reads().filter(url => url === exact)).toEqual([exact, exact]);
    expect(writes()).toEqual([approve]);
  });

  it("does not restore the old receipt after another verified administrator takes over", async () => {
    let viewer = admin;
    const newQueue = base + "?account=" + otherAdmin;
    const { reads, writes } = serve((url, options) => {
      if (url === "/api/v1/browser/me") return Response.json({ id: viewer, handle: "qa-admin", roles: ["admin"] });
      if (url.startsWith("/api/v1/browser/console?account="))
        return Response.json({ places: 2, accounts: 4, media: 0, database: "PostgreSQL", owner_transfers_available: true });
      if (url === queue) return Response.json([row]);
      if (url === newQueue) return Response.json([next]);
      if (url === approve && options.method === "POST") return responseError(503, "Réponse de recette non confirmée");
      if (url === exact) return viewer === admin ? responseError(503, "Reçu temporairement indisponible")
        : responseError(409, "Session modifiée");
      if (options.method === "GET") return Response.json([]);
      throw new Error("Unexpected synthetic HTTP request");
    });
    await mountWorkspace();
    await approveFirst();
    await vi.waitFor(() => expect(button(reread)).toBeEnabled());
    viewer = otherAdmin;
    await act(async () => button(reread)!.click());
    const verify = () => host.querySelector<HTMLButtonElement>('button[aria-label="Vérifier ma connexion pour les transferts de gestion"]');
    await vi.waitFor(() => expect(verify()).toBeEnabled());
    await act(async () => verify()!.click());
    await vi.waitFor(() => expect(button(examine, item(next.placeName))).toBeEnabled());
    expect(button(reread)).toBeUndefined();
    expect(item(row.placeName)).toBeNull();
    expect(reads().filter(url => url === exact)).toEqual([exact, exact]);
    expect(writes()).toEqual([approve]);
  });

  it.each(["same administrator", "different administrator"])("keeps a creation receipt scoped across navigation for the %s", async account => {
    let viewer = admin;
    let receiptPath = "";
    let requestId = "";
    let readsOfReceipt = 0;
    const otherQueue = base + "?account=" + otherAdmin;
    const rereadCreation = "Relire le reçu de création";
    const { reads, writes } = serve((url, options) => {
      if (url === "/api/v1/browser/me") return Response.json({ id: viewer, handle: "qa-admin", roles: ["admin"] });
      if (url.startsWith("/api/v1/browser/console?account=")) return Response.json({ places: 2, accounts: 4,
        media: 0, database: "PostgreSQL", owner_transfers_available: true, owner_transfer_create_available: true });
      if (url === queue && options.method === "POST") {
        const body = JSON.parse(String(options.body));
        expect(body).toEqual({ ...parties, requestId: expect.stringMatching(/^[a-f0-9-]{36}$/), reason: null, confirmed: true });
        requestId = body.requestId;
        receiptPath = `${base}/requests/${requestId}?account=${admin}`;
        return responseError(503, "Réponse de recette non confirmée");
      }
      if (url === receiptPath) {
        if (++readsOfReceipt === 1) return responseError(503, "Reçu temporairement indisponible");
        return viewer === admin ? Response.json({ ...parties, id, requestId, reason: null, createdAt: row.createdAt })
          : responseError(409, "Session modifiée");
      }
      if (url === queue) return Response.json(requestId ? [next, row] : [next]);
      if (url === otherQueue) return viewer === otherAdmin ? Response.json([next]) : responseError(409, "Session modifiée");
      if (options.method === "GET") return Response.json([]);
      throw new Error("Unexpected synthetic HTTP request");
    });
    await mountWorkspace();
    await submitCreation();
    await vi.waitFor(() => expect(button(rereadCreation)).toBeEnabled());

    await act(async () => host.querySelector<HTMLAnchorElement>('header a[href="/compte"]')!.click());
    await vi.waitFor(() => expect(host.querySelector("h1")).toHaveTextContent("Mon espace QMAPS"));
    expect(button(rereadCreation)).toBeUndefined();
    await act(async () => host.querySelector<HTMLAnchorElement>('header a[href="/console"]')!.click());
    await vi.waitFor(() => expect(item(row.placeName)).toBeInTheDocument());
    expect(button(rereadCreation)).toBeEnabled();
    expect(button("Préparer un transfert")).toBeUndefined();
    expect(item(row.placeName)?.querySelector("a")).toHaveAttribute("target", "_blank");
    expect(readsOfReceipt).toBe(1);

    if (account === "same administrator") {
      await clickQueueButton(rereadCreation);
      await vi.waitFor(() => expect(host).toHaveTextContent("La demande de transfert a été créée."));
      expect(item(row.placeName)?.querySelector("a")).not.toHaveAttribute("target");
    } else {
      const verify = () => host.querySelector<HTMLButtonElement>('button[aria-label="Vérifier ma connexion pour les transferts de gestion"]');
      const verifyChangedAccount = async () => {
        await vi.waitFor(() => expect(verify()).toBeEnabled());
        await act(async () => verify()!.click());
        await vi.waitFor(() => expect(button("Préparer un transfert")).toBeEnabled());
      };
      viewer = otherAdmin;
      await clickQueueButton(rereadCreation);
      await verifyChangedAccount();
      expect(item(row.placeName)).toBeNull();
      expect(button(rereadCreation)).toBeUndefined();
      viewer = admin;
      await clickQueueButton("Actualiser");
      await verifyChangedAccount();
      expect(item(row.placeName)).toBeInTheDocument();
      expect(button(rereadCreation)).toBeUndefined();
      expect(host).not.toHaveTextContent("La demande de transfert a été créée.");
    }
    expect(reads().filter(url => url.includes("/requests/"))).toEqual([receiptPath, receiptPath]);
    expect(writes()).toEqual([queue]);
  });

  it("does not reload the old administrator's queue after an exact conflict arrives after a change of account", async () => {
    const newQueue = base + "?account=" + otherAdmin;
    let finish!: (value: Response) => void;
    const late = new Promise<Response>(resolve => { finish = resolve; });
    const { request, reads, writes } = serve((url, options) => {
      if (url === queue) return Response.json([row]);
      if (url === newQueue) return Response.json([next]);
      if (url === approve && options.method === "POST") return late;
      throw new Error("Unexpected synthetic HTTP request");
    });
    await mount();
    await approveFirst();
    const active = request.mock.calls.find(([url]) => url === approve)?.[1].signal;
    expect(active?.aborted).toBe(false);
    await mount(otherAdmin);
    await vi.waitFor(() => expect(button(examine, item(next.placeName))).toBeEnabled());
    expect(active?.aborted).toBe(true);
    await act(async () => finish(responseError(409, stale)));
    expect(reads()).toEqual([queue, newQueue]);
    expect(writes()).toEqual([approve]);
    expect(host).not.toHaveTextContent(stale);
    expect(host).not.toHaveTextContent(row.placeName);
    expect(button(examine, item(next.placeName))).toBeEnabled();
  });
});

describe("relecture des décisions de transfert", () => {
  const refresh = "Actualiser les transferts";
  const rejected = { ...approved, status: "rejected", attributionConfirmed: false };
  const refusal = "Refus du transfert confirmé.";

  it.each([
    ["refus avec attribution", reject, rejected, refusal],
    ["approbation sans attribution", approve, approved, confirmed],
  ] as const)("attend un reçu cohérent (%s)", async (_, route, receipt, message) => {
    let readCount = 0;
    const conflict = { ...receipt, attributionConfirmed: !receipt.attributionConfirmed };
    const { reads, writes } = serve((url, options) => {
      if (url === queue) return Response.json(readCount === 2 ? [next] : [row, next]);
      if (url === route && options.method === "POST") return Response.json(conflict);
      if (url === exact) return Response.json(++readCount === 1 ? conflict : receipt);
      throw new Error("Unexpected transfer call");
    });
    await mount();
    if (route === approve) await approveFirst();
    else {
      await click(examine);
      await click("Refuser le transfert");
      await confirmDecision("Confirmer le refus du transfert");
    }
    await vi.waitFor(() => expect(button(reread)).toBeEnabled());
    expect(host).not.toHaveTextContent(message);
    expect(button(examine, item(next.placeName))).toBeDisabled();
    expect(reads()).toEqual([queue, exact]);
    await clickQueueButton(reread);
    await vi.waitFor(() => expect(host).toHaveTextContent(message));
    expect(button(examine, item(next.placeName))).toBeEnabled();
    expect(reads()).toEqual([queue, exact, exact, queue]);
    expect(writes()).toEqual([route]);
  });

  it.each([false, true])("écarte la demande déjà jugée et conserve les autres, pagination %s", async paging => {
    let fresh = false;
    const list = paging ? firstPage : queue;
    const another = { ...row, id: "381a0000-0000-4000-8000-000000000030" };
    const clarification = "Une autre demande pour cette fiche reste à examiner.";
    const { reads, writes } = serve((url, options) => {
      if (url === list) {
        const items = [fresh ? another : row, next];
        return Response.json(paging ? { items, nextCursor: null } : items);
      }
      if (url === approve && options.method === "POST") return Response.json(approved);
      throw new Error("Unexpected transfer call");
    });
    await mount(admin, paging);
    await approveFirst();
    await vi.waitFor(() => expect(button(examine, item(next.placeName))).toBeEnabled());
    expect(host).toHaveTextContent(confirmed);
    expect(host).toHaveTextContent("Le titulaire peut avoir changé depuis.");
    expect(item(row.placeName)).toBeNull();
    expect(host).not.toHaveTextContent(clarification);
    expect(button(refresh)).toBeEnabled();
    fresh = true;
    await clickQueueButton(refresh);
    await vi.waitFor(() => expect(button(examine, item(another.placeName))).toBeEnabled());
    expect(host).toHaveTextContent(clarification);
    expect(button(refresh)).toBeUndefined();
    expect(reads()).toEqual([list, list, list]);
    expect(writes()).toEqual([approve]);
  });

  it("conserve la clôture après navigation sans attribuer la décision d’un autre administrateur", async () => {
    let fresh = false;
    const { writes } = serve((url, options) => {
      if (url === "/api/v1/browser/me") return Response.json({ id: admin, handle: "qa-admin", roles: ["admin"] });
      if (url === `/api/v1/browser/console?account=${admin}`)
        return Response.json({ places: 2, accounts: 4, media: 0, database: "PostgreSQL", owner_transfers_available: true });
      if (url === queue) return Response.json(fresh ? [] : [row]);
      if (url === approve && options.method === "POST") return responseError(503, "Réponse perdue");
      if (url === exact) return Response.json({ ...rejected, decidedByViewer: false });
      if (options.method === "GET") return Response.json([]);
      throw new Error("Unexpected transfer call");
    });
    await mountWorkspace();
    await approveFirst();
    await vi.waitFor(() => expect(host).toHaveTextContent("Le reçu ne confirme pas cette décision"));
    expect(host).not.toHaveTextContent(confirmed);
    expect(host).not.toHaveTextContent(refusal);
    await act(async () => host.querySelector<HTMLAnchorElement>('header a[href="/compte"]')!.click());
    await vi.waitFor(() => expect(host.querySelector("h1")).toHaveTextContent("Mon espace QMAPS"));
    await act(async () => host.querySelector<HTMLAnchorElement>('header a[href="/console"]')!.click());
    await vi.waitFor(() => expect(button(refresh)).toBeEnabled());
    expect(item(row.placeName)).toBeNull();
    expect(host).not.toHaveTextContent("Aucun transfert en attente.");
    fresh = true;
    await clickQueueButton(refresh);
    await vi.waitFor(() => expect(host).toHaveTextContent("Aucun transfert en attente."));
    expect(button(refresh)).toBeUndefined();
    expect(writes()).toEqual([approve]);
  });

  it("masque la file après une perte de session pendant l’actualisation", async () => {
    let viewer = admin;
    const { reads, writes } = serve((url, options) => {
      if (url === "/api/v1/browser/me") return Response.json({ id: viewer, handle: "qa-admin", roles: ["admin"] });
      if (url.startsWith("/api/v1/browser/console?account="))
        return Response.json({ places: 2, accounts: 4, media: 0, database: "PostgreSQL", owner_transfers_available: true });
      if (url === queue) return viewer === admin ? Response.json([row, next]) : responseError(409, "Session modifiée");
      if (url === base + "?account=" + otherAdmin) return Response.json([next]);
      if (url === approve && options.method === "POST") return Response.json(approved);
      if (options.method === "GET") return Response.json([]);
      throw new Error("Unexpected transfer call");
    });
    await mountWorkspace();
    await approveFirst();
    await vi.waitFor(() => expect(button(refresh)).toBeEnabled());
    viewer = otherAdmin;
    await clickQueueButton(refresh);
    const verify = () => host.querySelector<HTMLButtonElement>('button[aria-label="Vérifier ma connexion pour les transferts de gestion"]');
    await vi.waitFor(() => expect(verify()).toBeEnabled());
    expect(item(next.placeName)).toBeNull();
    expect(host).not.toHaveTextContent(confirmed);
    expect(button(refresh)).toBeUndefined();
    await act(async () => verify()!.click());
    await vi.waitFor(() => expect(button(examine, item(next.placeName))).toBeEnabled());
    expect(host).not.toHaveTextContent(confirmed);
    expect(button(refresh)).toBeUndefined();
    expect(reads().filter(url => url.startsWith(base))).toEqual([queue, queue, queue, base + "?account=" + otherAdmin]);
    expect(writes()).toEqual([approve]);
  });
});
