import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnedWaitlistQueue from "@/components/account/OwnedWaitlistQueue";
import { ownedApi, QmapsRequestError } from "@/lib/ownedApi";

vi.mock("@/lib/ownedApi", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/ownedApi")>(),
  ownedApi: vi.fn(),
}));

const api = vi.mocked(ownedApi);
const listing = "a1000000-0000-4000-8000-000000000001";
const viewer = "b1000000-0000-4000-8000-000000000002";
const otherViewer = "b2000000-0000-4000-8000-000000000002";
const id = "c1000000-0000-4000-8000-000000000003";
const row = { id, guest_name: "Invitée de recette", status: "pending", party_size: 2, created_at: "2026-12-01T13:00:00.000Z" };
const otherRow = { ...row, id: "d1000000-0000-4000-8000-000000000004", guest_name: "Deuxième invitée" };
const cursor = "eyJrIjoiY3Vyc2V1cl9kZS1yZWNldHRlIn0";
const path = `places/${listing}/waitlist/queue`;
const getPath = `${path}?account=${viewer}`;
const patchPath = `${path}/${id}?account=${viewer}`;
const nextPath = `${getPath}&after=${cursor}`;

let host: HTMLDivElement;
let root: Root;
let cache: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  notifyManager.setNotifyFunction(callback => { act(callback); });
});

afterEach(() => {
  act(() => root.unmount());
  cache.clear();
  host.remove();
  notifyManager.setNotifyFunction(callback => { callback(); });
  vi.unstubAllGlobals();
  vi.useRealTimers();
  api.mockReset();
});

function button(label: string) {
  return [...host.querySelectorAll("button")].find(item => item.textContent === label)!;
}

async function render(account = viewer) {
  await act(async () => root.render(<QueryClientProvider client={cache}>
    <OwnedWaitlistQueue viewer={account} place={listing} />
  </QueryClientProvider>));
}

async function open() {
  await act(async () => button("Ouvrir la liste d’attente").click());
}

describe("native merchant waitlist", () => {
  it("offers a same-account retry after the waitlist page stops responding", async () => {
    vi.useFakeTimers();
    api.mockReturnValueOnce(new Promise(() => {}))
      .mockResolvedValueOnce({ requests: [row], nextCursor: cursor });
    await render();
    await open();
    const read = api.mock.calls[0][3];
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(button("Recharger les demandes")).toBeEnabled();
    expect(read?.aborted).toBe(true);
    await act(async () => button("Recharger les demandes").click());
    await act(async () => vi.advanceTimersByTimeAsync(100));
    expect(host).toHaveTextContent(row.guest_name);
    expect(api.mock.calls.map(([route, method]) => [route, method])).toEqual([[getPath, "GET"], [getPath, "GET"]]);
  });

  it("laisse confirmer une autre décision seulement après un refus explicite avant écriture", async () => {
    api.mockResolvedValueOnce({ requests: [row], nextCursor: null })
      .mockRejectedValueOnce(new QmapsRequestError(503, "Indisponible", "waitlist_decision_not_attempted"))
      .mockResolvedValueOnce({ id, status: "declined" })
      .mockResolvedValueOnce({ requests: [], nextCursor: null });
    await render();
    await open();
    await vi.waitFor(() => expect(button("Accepter")).toBeEnabled());
    await act(async () => button("Accepter").click());
    expect(host).toHaveTextContent("La décision n’a pas été enregistrée.");
    expect(button("Vérifier l’état de la demande")).toBeUndefined();
    expect(button("Refuser")).toBeEnabled();
    expect(api).toHaveBeenCalledTimes(2);
    await act(async () => button("Refuser").click());
    await vi.waitFor(() => expect(host).toHaveTextContent("La demande a été mise à jour."));
    expect(api.mock.calls.map(([, method, data]) => [method, data])).toEqual([
      ["GET", undefined], ["PATCH", { from: "pending", to: "accepted" }],
      ["PATCH", { from: "pending", to: "declined" }], ["GET", undefined],
    ]);
  });

  it.each([[503, "other"], [500, "waitlist_decision_not_attempted"]] as const)(
    "maintient la vérification pour un résultat incertain (%s, %s)", async (status, code) => {
      const page = { requests: [row], nextCursor: null };
      api.mockResolvedValueOnce(page).mockRejectedValueOnce(new QmapsRequestError(status, "Erreur", code))
        .mockResolvedValueOnce(page);
      await render();
      await open();
      await vi.waitFor(() => expect(button("Accepter")).toBeEnabled());
      await act(async () => button("Accepter").click());
      await vi.waitFor(() => expect(button("Vérifier l’état de la demande")).toBeEnabled());
      expect(button("Refuser")).toBeDisabled();
      expect(api.mock.calls.map(([, method]) => method)).toEqual(["GET", "PATCH", "GET"]);
    });

  it("recovers a stalled transition and exact status read without sending another decision", async () => {
    vi.useFakeTimers();
    api.mockResolvedValueOnce({ requests: [{ ...row, status: "accepted" }], nextCursor: null })
      .mockReturnValueOnce(new Promise(() => {}))
      .mockReturnValueOnce(new Promise(() => {}))
      .mockReturnValueOnce(new Promise(() => {}))
      .mockResolvedValueOnce({ id, status: "completed" });
    await render();
    await open();
    await act(async () => vi.advanceTimersByTimeAsync(100));
    await act(async () => button("Terminer").click());
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(host).toHaveTextContent("La mise à jour n’a pas pu être confirmée.");
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(button("Vérifier l’état de la demande")).toBeEnabled();
    expect(button("Terminer")).toBeUndefined();
    await act(async () => button("Vérifier l’état de la demande").click());
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(host).toHaveTextContent("Impossible de vérifier l’état de cette demande.");
    expect(button("Vérifier l’état de la demande")).toBeEnabled();
    await act(async () => button("Vérifier l’état de la demande").click());
    expect(host).toHaveTextContent("La demande est actuellement terminée.");
    expect(host).not.toHaveTextContent("La demande a été mise à jour.");
    expect(api.mock.calls.slice(1, 4).map(call => call[3]?.aborted)).toEqual([true, true, true]);
    expect(api.mock.calls.map(([route, method]) => [route, method])).toEqual([
      [getPath, "GET"], [patchPath, "PATCH"], [getPath, "GET"], [patchPath, "GET"], [patchPath, "GET"],
    ]);
  });

  it("loads lazily and uses only the opaque cursor and its scoped back history", async () => {
    api.mockResolvedValueOnce({ requests: [row], nextCursor: cursor })
      .mockResolvedValueOnce({ requests: [otherRow], nextCursor: null })
      .mockResolvedValueOnce({ requests: [row], nextCursor: cursor });
    await render();
    expect(api).not.toHaveBeenCalled();
    expect(host).not.toHaveTextContent(row.guest_name);
    await open();
    await vi.waitFor(() => expect(host).toHaveTextContent(row.guest_name));
    expect(api).toHaveBeenNthCalledWith(1, getPath, "GET", undefined, expect.any(AbortSignal));
    await act(async () => button("Suivant").click());
    await vi.waitFor(() => expect(host).toHaveTextContent(otherRow.guest_name));
    expect(host).not.toHaveTextContent(row.guest_name);
    expect(api).toHaveBeenNthCalledWith(2, nextPath, "GET", undefined, expect.any(AbortSignal));
    expect(button("Suivant")).toBeDisabled();
    await act(async () => button("Précédent").click());
    await vi.waitFor(() => expect(host).toHaveTextContent(row.guest_name));
    expect(host).not.toHaveTextContent(otherRow.guest_name);
    expect(api).toHaveBeenNthCalledWith(3, getPath, "GET", undefined, expect.any(AbortSignal));
    expect(button("Précédent")).toBeDisabled();
  });

  it("keeps the page usable with an inherited name of 80 code points plus outer spaces", async () => {
    const guestName = "  Chloé " + "🌿".repeat(74) + "  ";
    expect(Array.from(guestName.trim())).toHaveLength(80);
    expect(guestName.length).toBeGreaterThan(80);
    api.mockResolvedValueOnce({ requests: [{ ...row, guest_name: guestName }, otherRow], nextCursor: null });
    await render();
    await open();
    await vi.waitFor(() => expect(host).toHaveTextContent(otherRow.guest_name));
    expect(host).toHaveTextContent(guestName.trim());
    const otherAction = [...host.querySelectorAll("button")].find(element =>
      element.getAttribute("aria-label") === `Accepter la demande de ${otherRow.guest_name}`);
    expect(otherAction).toBeEnabled();
    expect(api).toHaveBeenCalledExactlyOnceWith(getPath, "GET", undefined, expect.any(AbortSignal));
  });

  it("keeps the same cursor when the final request leaves its page and allows going back", async () => {
    api.mockResolvedValueOnce({ requests: [row], nextCursor: cursor })
      .mockResolvedValueOnce({ requests: [{ ...otherRow, status: "accepted" }], nextCursor: null })
      .mockResolvedValueOnce({ id: otherRow.id, status: "completed" })
      .mockResolvedValueOnce({ requests: [], nextCursor: null })
      .mockResolvedValueOnce({ requests: [row], nextCursor: null });
    await render();
    await open();
    await vi.waitFor(() => expect(button("Suivant")).toBeEnabled());
    await act(async () => button("Suivant").click());
    await vi.waitFor(() => expect(button("Terminer")).toBeEnabled());
    await act(async () => button("Terminer").click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Aucune demande en cours sur cette page."));
    expect(host).toHaveTextContent("La demande a été mise à jour.");
    expect(api).toHaveBeenNthCalledWith(3, `${path}/${otherRow.id}?account=${viewer}`, "PATCH", { from: "accepted", to: "completed" }, expect.any(AbortSignal));
    expect(api).toHaveBeenNthCalledWith(4, nextPath, "GET", undefined, expect.any(AbortSignal));
    await act(async () => button("Précédent").click());
    await vi.waitFor(() => expect(host).toHaveTextContent(row.guest_name));
    expect(api.mock.calls.map(call => call[1])).toEqual(["GET", "GET", "PATCH", "GET", "GET"]);
    expect(api).toHaveBeenNthCalledWith(5, getPath, "GET", undefined, expect.any(AbortSignal));
  });

  it("keeps a successful transition if its re-read fails and retries only GET", async () => {
    let resolve!: (receipt: unknown) => void;
    const pending = new Promise(accept => { resolve = accept; });
    api.mockResolvedValueOnce({ requests: [row], nextCursor: null })
      .mockReturnValueOnce(pending)
      .mockRejectedValueOnce(new QmapsRequestError(503, "Temporaire"))
      .mockResolvedValueOnce({ requests: [{ ...row, status: "accepted" }], nextCursor: null });
    await render();
    await open();
    await vi.waitFor(() => expect(button("Accepter")).toBeEnabled());
    const accept = button("Accepter");
    await act(async () => { accept.click(); accept.click(); });
    expect(api).toHaveBeenCalledTimes(2);
    expect(api).toHaveBeenNthCalledWith(2, patchPath, "PATCH", { from: "pending", to: "accepted" }, expect.any(AbortSignal));
    expect(button("Accepter")).toBeDisabled();
    await act(async () => resolve({ id, status: "accepted" }));
    await vi.waitFor(() => expect(host).toHaveTextContent("Impossible de charger les demandes de liste d’attente."));
    expect(host).toHaveTextContent("La demande a été mise à jour.");
    expect(button("Accepter")).toBeUndefined();
    await act(async () => button("Recharger les demandes").click());
    await vi.waitFor(() => expect(button("Terminer")).toBeEnabled());
    expect(api.mock.calls.map(call => call[1])).toEqual(["GET", "PATCH", "GET", "GET"]);
  });

  it("keeps confirmed acceptance and completion when the page still shows the previous status", async () => {
    const pending = { requests: [row, otherRow], nextCursor: cursor };
    const accepted = { requests: [{ ...row, status: "accepted" }, otherRow], nextCursor: cursor };
    const actionFor = (verb: string) => [...host.querySelectorAll("button")]
      .find(element => element.getAttribute("aria-label") === `${verb} la demande de ${row.guest_name}`);
    api.mockResolvedValueOnce(pending)
      .mockResolvedValueOnce({ id, status: "accepted" })
      .mockResolvedValueOnce(pending)
      .mockResolvedValueOnce({ id, status: "completed" })
      .mockResolvedValueOnce(accepted)
      .mockResolvedValueOnce({ requests: [], nextCursor: null })
      .mockResolvedValueOnce(accepted);
    await render();
    await open();
    await vi.waitFor(() => expect(actionFor("Accepter")).toBeEnabled());
    await act(async () => actionFor("Accepter")!.click());
    await vi.waitFor(() => expect(button("Suivant")).toBeEnabled());
    expect(host).toHaveTextContent("La demande a été mise à jour.");
    expect(actionFor("Accepter")).toBeUndefined();
    expect(actionFor("Terminer")).toBeEnabled();

    await act(async () => actionFor("Terminer")!.click());
    await vi.waitFor(() => expect(button("Suivant")).toBeEnabled());
    expect(host).toHaveTextContent("La demande a été mise à jour.");
    expect(host).not.toHaveTextContent(row.guest_name);
    expect(host).toHaveTextContent(otherRow.guest_name);
    await act(async () => button("Suivant").click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Aucune demande en cours sur cette page."));
    await act(async () => button("Précédent").click());
    await vi.waitFor(() => expect(host).toHaveTextContent(otherRow.guest_name));
    expect(host).not.toHaveTextContent(row.guest_name);
    expect(api).toHaveBeenNthCalledWith(2, patchPath, "PATCH", { from: "pending", to: "accepted" }, expect.any(AbortSignal));
    expect(api).toHaveBeenNthCalledWith(4, patchPath, "PATCH", { from: "accepted", to: "completed" }, expect.any(AbortSignal));
    expect(api.mock.calls.map(([route, method]) => [route, method])).toEqual([
      [getPath, "GET"], [patchPath, "PATCH"], [getPath, "GET"], [patchPath, "PATCH"], [getPath, "GET"], [nextPath, "GET"], [getPath, "GET"],
    ]);
  });

  it("keeps a confirmed terminal request out of a stale waitlist page", async () => {
    const stale = { requests: [{ ...row, status: "accepted" }, otherRow], nextCursor: cursor };
    api.mockResolvedValueOnce(stale)
      .mockResolvedValueOnce({ id, status: "completed" })
      .mockResolvedValueOnce(stale);
    await render();
    await open();
    await vi.waitFor(() => expect(button("Terminer")).toBeEnabled());
    await act(async () => button("Terminer").click());
    await vi.waitFor(() => expect(button("Suivant")).toBeEnabled());
    expect(host).toHaveTextContent("La demande a été mise à jour.");
    expect(host).not.toHaveTextContent(row.guest_name);
    expect(host).toHaveTextContent(otherRow.guest_name);
    expect(api.mock.calls.map(([route, method]) => [route, method])).toEqual([
      [getPath, "GET"], [patchPath, "PATCH"], [getPath, "GET"],
    ]);
  });

  it.each([401, 403, 404, 409])("masque les demandes après un refus de lecture de la file (%s) sans rejouer la décision", async status => {
    const page = { requests: [row], nextCursor: null };
    api.mockResolvedValueOnce(page)
      .mockRejectedValueOnce(status === 409 ? new QmapsRequestError(409, "Session modifiée") : new Error("Réponse perdue"))
      .mockRejectedValueOnce(new QmapsRequestError(status, "Accès refusé"))
      .mockRejectedValueOnce(new QmapsRequestError(503, "Lecture indisponible"))
      .mockResolvedValueOnce(page)
      .mockResolvedValueOnce({ id, status: "pending" });
    await render();
    await open();
    await vi.waitFor(() => expect(button("Accepter")).toBeEnabled());
    await act(async () => button("Accepter").click());
    await vi.waitFor(() => expect(button("Recharger les demandes")).toBeEnabled());
    for (const count of [3, 4]) {
      expect(api).toHaveBeenCalledTimes(count);
      expect(host.innerHTML).not.toContain(row.guest_name);
      expect(host.querySelector("time")).toBeNull();
      expect(button("Vérifier l’état de la demande")).toBeUndefined();
      await act(async () => button("Recharger les demandes").click());
      if (count === 3) await vi.waitFor(() => expect(button("Recharger les demandes")).toBeEnabled());
    }
    await vi.waitFor(() => expect(button("Vérifier l’état de la demande")).toBeEnabled());
    expect(button("Accepter")).toBeDisabled();
    await act(async () => button("Vérifier l’état de la demande").click());
    await vi.waitFor(() => expect(button("Accepter")).toBeEnabled());
    expect(api.mock.calls.map(([route, method]) => [route, method])).toEqual([
      [getPath, "GET"], [patchPath, "PATCH"], [getPath, "GET"],
      [getPath, "GET"], [getPath, "GET"], [patchPath, "GET"],
    ]);
  });

  it("masque aussi la file si la session change pendant la vérification individuelle", async () => {
    const page = { requests: [row, otherRow], nextCursor: null };
    api.mockResolvedValueOnce(page)
      .mockRejectedValueOnce(new QmapsRequestError(503, "Réponse perdue"))
      .mockResolvedValueOnce(page)
      .mockRejectedValueOnce(new QmapsRequestError(409, "Session modifiée"))
      .mockResolvedValueOnce(page);
    await render();
    await open();
    await vi.waitFor(() => expect(button("Accepter")).toBeEnabled());
    await act(async () => button("Accepter").click());
    await vi.waitFor(() => expect(button("Vérifier l’état de la demande")).toBeEnabled());
    await act(async () => button("Vérifier l’état de la demande").click());
    await vi.waitFor(() => expect(button("Recharger les demandes")).toBeEnabled());
    expect(host.innerHTML).not.toContain(row.guest_name);
    expect(host.innerHTML).not.toContain(otherRow.guest_name);
    expect(host.querySelector("time")).toBeNull();
    await act(async () => button("Recharger les demandes").click());
    await vi.waitFor(() => expect(button("Vérifier l’état de la demande")).toBeEnabled());
    expect(button("Accepter")).toBeDisabled();
    expect(api.mock.calls.map(call => call[1])).toEqual(["GET", "PATCH", "GET", "GET", "GET"]);
  });

  it("refreshes after a stale status without confirming it or repeating the transition", async () => {
    api.mockResolvedValueOnce({ requests: [row], nextCursor: null })
      .mockRejectedValueOnce(new QmapsRequestError(409, "État modifié"))
      .mockResolvedValueOnce({ requests: [], nextCursor: null });
    await render();
    await open();
    await vi.waitFor(() => expect(button("Accepter")).toBeEnabled());
    await act(async () => button("Accepter").click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Aucune demande en cours sur cette page."));
    expect(host).toHaveTextContent("La demande ou la session a changé.");
    expect(host).not.toHaveTextContent("La demande a été mise à jour.");
    expect(api.mock.calls.map(call => call[1])).toEqual(["GET", "PATCH", "GET"]);
  });

  it.each(["completed", "cancelled"] as const)(
    "reads a vanished request after a lost terminal response (%s), without replaying",
    async status => {
      api.mockResolvedValueOnce({ requests: [{ ...row, status: "accepted" }], nextCursor: null })
        .mockRejectedValueOnce(new QmapsRequestError(503, "Réponse perdue"))
        .mockResolvedValueOnce({ requests: [], nextCursor: null })
        .mockResolvedValueOnce({ id, status });
      await render();
      await open();
      await vi.waitFor(() => expect(button("Terminer")).toBeEnabled());
      await act(async () => button("Terminer").click());
      await vi.waitFor(() => expect(host).toHaveTextContent("Aucune demande en cours sur cette page."));
      expect(host).toHaveTextContent("La mise à jour n’a pas pu être confirmée.");
      expect(button("Vérifier l’état de la demande")).toBeEnabled();
      await act(async () => button("Vérifier l’état de la demande").click());
      await vi.waitFor(() => expect(host).toHaveTextContent(
        status === "completed" ? "La demande est actuellement terminée." : "La demande est actuellement annulée."));
      expect(host).not.toHaveTextContent("La demande a été mise à jour.");
      expect(button("Vérifier l’état de la demande")).toBeUndefined();
      expect(api.mock.calls.map(call => call[1])).toEqual(["GET", "PATCH", "GET", "GET"]);
      expect(api).toHaveBeenNthCalledWith(4, patchPath, "GET", undefined, expect.any(AbortSignal));
    },
  );

  it.each([
    { from: "pending", to: "accepted", action: "Accepter", expected: "acceptée", nextAction: "Terminer" },
    { from: "accepted", to: "completed", action: "Terminer", expected: "terminée", nextAction: null },
  ] as const)("reconciles the stale page with the exact request read ($from → $to)", async ({ from, to, action, expected, nextAction }) => {
    const stale = { requests: [{ ...row, status: from }, otherRow], nextCursor: cursor };
    const actionFor = (verb: string) => [...host.querySelectorAll("button")]
      .find(element => element.getAttribute("aria-label") === `${verb} la demande de ${row.guest_name}`);
    api.mockResolvedValueOnce(stale)
      .mockRejectedValueOnce(new QmapsRequestError(503, "Réponse perdue"))
      .mockResolvedValueOnce(stale)
      .mockResolvedValueOnce({ id, status: to });
    await render();
    await open();
    await vi.waitFor(() => expect(actionFor(action)).toBeEnabled());
    await act(async () => actionFor(action)!.click());
    await vi.waitFor(() => expect(button("Vérifier l’état de la demande")).toBeEnabled());
    expect(actionFor(action)).toBeDisabled();

    await act(async () => button("Vérifier l’état de la demande").click());
    await vi.waitFor(() => expect(host).toHaveTextContent(`La demande est actuellement ${expected}.`));
    expect(actionFor(action)).toBeUndefined();
    if (nextAction) expect(actionFor(nextAction)).toBeEnabled();
    else expect(host).not.toHaveTextContent(row.guest_name);
    expect(host).toHaveTextContent(otherRow.guest_name);
    expect(button("Suivant")).toBeEnabled();
    expect(api.mock.calls.map(([endpoint, method]) => [endpoint, method])).toEqual([
      [getPath, "GET"], [patchPath, "PATCH"], [getPath, "GET"], [patchPath, "GET"],
    ]);
  });

  it("garde la relecture de la demande sortie de la file après le traitement d’une autre", async () => {
    const otherPath = `${path}/${otherRow.id}?account=${viewer}`;
    api.mockResolvedValueOnce({ requests: [{ ...row, status: "accepted" }, otherRow], nextCursor: null })
      .mockRejectedValueOnce(new QmapsRequestError(503, "Réponse perdue"))
      .mockResolvedValueOnce({ requests: [otherRow], nextCursor: null })
      .mockResolvedValueOnce({ id: otherRow.id, status: "accepted" })
      .mockResolvedValueOnce({ requests: [{ ...otherRow, status: "accepted" }], nextCursor: null })
      .mockResolvedValueOnce({ id, status: "completed" });
    await render();
    await open();
    await vi.waitFor(() => expect(button("Terminer")).toBeEnabled());
    await act(async () => button("Terminer").click());
    await vi.waitFor(() => expect(button("Accepter")).toBeEnabled());
    expect(button("Vérifier l’état de la demande")).toBeEnabled();
    await act(async () => button("Accepter").click());
    await vi.waitFor(() => expect(button("Terminer")).toBeEnabled());
    expect(host).toHaveTextContent("La demande a été mise à jour.");
    expect(button("Vérifier l’état de la demande")).toBeEnabled();
    await act(async () => button("Vérifier l’état de la demande").click());
    await vi.waitFor(() => expect(host).toHaveTextContent("La demande est actuellement terminée."));
    expect(api.mock.calls.map(([endpoint, method]) => [endpoint, method])).toEqual([
      [getPath, "GET"], [patchPath, "PATCH"], [getPath, "GET"],
      [otherPath, "PATCH"], [getPath, "GET"], [patchPath, "GET"],
    ]);
  });

  it("relit indépendamment deux demandes incertaines sans les renvoyer", async () => {
    const otherPath = `${path}/${otherRow.id}?account=${viewer}`;
    const labelled = (name: string) => [...host.querySelectorAll("button")]
      .find(node => node.getAttribute("aria-label") === name);
    api.mockResolvedValueOnce({ requests: [{ ...row, status: "accepted" }, otherRow], nextCursor: null })
      .mockRejectedValueOnce(new QmapsRequestError(503, "Réponse perdue"))
      .mockResolvedValueOnce({ requests: [{ ...row, status: "accepted" }, otherRow], nextCursor: null })
      .mockRejectedValueOnce(new QmapsRequestError(503, "Réponse perdue"))
      .mockResolvedValueOnce({ requests: [], nextCursor: null })
      .mockResolvedValueOnce({ id: otherRow.id, status: "declined" })
      .mockResolvedValueOnce({ id, status: "completed" });
    await render();
    await open();
    await vi.waitFor(() => expect(button("Terminer")).toBeEnabled());
    await act(async () => button("Terminer").click());
    await vi.waitFor(() => expect(button("Refuser")).toBeEnabled());
    expect(button("Terminer")).toBeDisabled();
    await act(async () => button("Refuser").click());
    const verifyOther = () => labelled("Vérifier l’état de la demande de " + otherRow.guest_name);
    await vi.waitFor(() => expect(verifyOther()).toBeEnabled());
    expect(labelled("Vérifier l’état de la demande de " + row.guest_name)).toBeEnabled();
    await act(async () => verifyOther()!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("La demande est actuellement refusée."));
    await act(async () => button("Vérifier l’état de la demande").click());
    await vi.waitFor(() => expect(host).toHaveTextContent("La demande est actuellement terminée."));
    expect(button("Vérifier l’état de la demande")).toBeUndefined();
    expect(api.mock.calls.map(([endpoint, method]) => [endpoint, method])).toEqual([
      [getPath, "GET"], [patchPath, "PATCH"], [getPath, "GET"],
      [otherPath, "PATCH"], [getPath, "GET"], [otherPath, "GET"], [patchPath, "GET"],
    ]);
  });

  it("does not infer a terminal result from an older API or a different request", async () => {
    api.mockResolvedValueOnce({ requests: [row], nextCursor: null })
      .mockRejectedValueOnce(new QmapsRequestError(409, "État modifié"))
      .mockResolvedValueOnce({ requests: [], nextCursor: null })
      .mockRejectedValueOnce(new QmapsRequestError(404, "Introuvable"))
      .mockResolvedValueOnce({ id: otherRow.id, status: "declined" });
    await render();
    await open();
    await vi.waitFor(() => expect(button("Refuser")).toBeEnabled());
    await act(async () => button("Refuser").click());
    await vi.waitFor(() => expect(button("Vérifier l’état de la demande")).toBeEnabled());
    for (let count = 4; count <= 5; count++) {
      await act(async () => button("Vérifier l’état de la demande").click());
      await vi.waitFor(() => expect(host).toHaveTextContent("Impossible de vérifier l’état de cette demande."));
      expect(api).toHaveBeenCalledTimes(count);
      expect(host).not.toHaveTextContent("La demande est actuellement refusée.");
      expect(button("Vérifier l’état de la demande")).toBeEnabled();
    }
    expect(api.mock.calls.map(call => call[1])).toEqual(["GET", "PATCH", "GET", "GET", "GET"]);
  });

  it("does not reopen an old private queue when a transition completes after a viewer change", async () => {
    let resolve!: (receipt: unknown) => void;
    const pending = new Promise(accept => { resolve = accept; });
    api.mockResolvedValueOnce({ requests: [row], nextCursor: null }).mockReturnValueOnce(pending);
    await render();
    await open();
    await vi.waitFor(() => expect(button("Accepter")).toBeEnabled());
    await act(async () => button("Accepter").click());
    await render(otherViewer);
    await act(async () => resolve({ id, status: "accepted" }));
    expect(api.mock.calls.map(call => call[1])).toEqual(["GET", "PATCH"]);
    expect(host).not.toHaveTextContent("La demande a été mise à jour.");
    expect(host).not.toHaveTextContent(row.guest_name);
  });

  it("hides prior-account requests when the feature is unavailable to the next viewer", async () => {
    api.mockResolvedValueOnce({ requests: [row], nextCursor: null })
      .mockRejectedValueOnce(new QmapsRequestError(404, "Introuvable"));
    await render();
    await open();
    await vi.waitFor(() => expect(host).toHaveTextContent(row.guest_name));
    await render(otherViewer);
    expect(host).not.toHaveTextContent(row.guest_name);
    expect(api).toHaveBeenCalledTimes(1);
    await open();
    await vi.waitFor(() => expect(host).toHaveTextContent("La file native n’est pas disponible pour cette fiche."));
    expect(api).toHaveBeenNthCalledWith(2, `${path}?account=${otherViewer}`, "GET", undefined, expect.any(AbortSignal));
    expect(host).not.toHaveTextContent(row.guest_name);
    expect(button("Accepter")).toBeUndefined();
  });
});
