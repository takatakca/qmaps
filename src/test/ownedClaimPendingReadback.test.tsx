import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnClaimHistory from "@/components/account/OwnClaimHistory";
import { OwnedClaim, OwnedClaimDraftScope } from "@/components/account/OwnedClaims";

const base = "/api/v1/browser/places/";
const viewer = "380a0000-0000-4000-8000-000000000001";
const otherViewer = "380a0000-0000-4000-8000-000000000002";
const listing = { id: "380a0000-0000-4000-8000-000000000010", name: "Commerce Alpha", city: "Laval" };
const otherListing = { id: "380a0000-0000-4000-8000-000000000011", name: "Commerce Bravo", city: "Laval" };
const claimId = "380a0000-0000-4000-8000-000000000020";
const claimRoute = (account: string, place: string) => `${base}${place}/claim?account=${account}`;
const route = claimRoute(viewer, listing.id);
const pending = { status: "pending", claimId };
const accepted = "Le reçu QMAPS confirme que votre envoi a été enregistré.";
const withdraw = "Retirer ma demande";
const submit = "Envoyer la demande";
const contact = { contactName: "Responsable de recette", email: "recette@example.invalid", message: "Je suis responsable de ce commerce." };
const abortable = () => {
  let finish!: (response: Response) => void;
  const promise = new Promise<Response>(resolve => { finish = resolve; });
  return { promise, finish };
};
const button = (text: string) => [...host.querySelectorAll("button")].find(el => el.textContent?.trim() === text);
let host: HTMLDivElement;
let root: Root;
let queryClient: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  queryClient = new QueryClient();
  notifyManager.setNotifyFunction(callback => { act(callback); });
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  queryClient.clear();
  notifyManager.setNotifyFunction(callback => callback());
  vi.unstubAllGlobals();
});

function fixture(status: () => Response | Promise<Response>, posted?: (requestId: string) => Response | Promise<Response>,
  history?: () => Response | Promise<Response>, receipt?: () => Response | Promise<Response>) {
  let receiptPath = "";
  let acceptedPost = false;
  const request = vi.fn(async (url: string, options: RequestInit) => {
    if ([viewer, otherViewer].some(id => url === base + listing.id + "?account=" + id))
      return Response.json({ ...listing, claimable: true });
    if (url === base + otherListing.id + "?account=" + viewer) return Response.json({ ...otherListing, claimable: true });
    if (url === route && options.method === "POST") {
      const fields = JSON.parse(String(options.body));
      expect(fields).toEqual({ ...contact, requestId: expect.any(String) });
      receiptPath = base + listing.id + "/claim/receipt?account=" + viewer + "&requestId=" + fields.requestId;
      acceptedPost = true;
      return posted?.(fields.requestId) ?? Response.json({ status: "pending", requestId: fields.requestId });
    }
    if (receipt && url === receiptPath && options.method === "GET") return receipt();
    if (history && url === "/api/v1/browser/me/claims?account=" + viewer) return history();
    if (url === route && options.method === "GET") return acceptedPost ? status() : Response.json({ status: "none" });
    if ([claimRoute(otherViewer, listing.id), claimRoute(viewer, otherListing.id)].includes(url) && options.method === "GET") {
      return Response.json({ status: "none" });
    }
    throw new Error("Unexpected synthetic HTTP route");
  });
  vi.stubGlobal("fetch", request);
  return {
    request,
    claimCalls: () => request.mock.calls.filter(([url]) => url.includes("/claim?")).map(([url, opts]) => [url, opts.method]),
    writes: () => request.mock.calls.filter(([, opts]) => opts.method !== "GET").map(([url, opts]) => [url, opts.method]),
  };
}

async function mount(account = viewer, place = listing, history = false) {
  await act(async () => root.render(<QueryClientProvider client={queryClient}><MemoryRouter
    future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <OwnedClaimDraftScope>{history
      ? <OwnClaimHistory viewer={account} available onVerifySession={vi.fn()} />
      : <OwnedClaim userId={account} place={place} onVerifySession={vi.fn()} />}</OwnedClaimDraftScope>
  </MemoryRouter></QueryClientProvider>));
}
async function click(text: string) {
  await vi.waitFor(() => expect(button(text), text).toBeEnabled());
  await act(async () => button(text)!.click());
}
async function send() {
  await vi.waitFor(() => expect(button(submit)).toBeEnabled());
  await act(async () => {
    for (const [key, value] of Object.entries(contact)) {
      const node = host.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[name="${key}"]`)!;
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node), "value")!.set!.call(node, value);
      node.dispatchEvent(new Event("input", { bubbles: true }));
    }
    host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}

describe("relecture de la revendication après un reçu d’envoi exact", () => {
  it("offers withdrawal in the same screen only after the scoped GET returns a pending claim ID", async () => {
    const { claimCalls, writes } = fixture(() => Response.json(pending));
    await mount();
    await send();
    await vi.waitFor(() => expect(button(withdraw)).toBeEnabled());
    expect(claimCalls()).toEqual([[route, "GET"], [route, "POST"], [route, "GET"]]);
    expect(writes()).toEqual([[route, "POST"]]);
    expect(button("Confirmer le retrait")).toBeUndefined();
    expect(host.querySelector("form")).toBeNull();
  });

  it("keeps the acceptance after a 503 and retries only the exact GET when requested", async () => {
    let blocked = true;
    const { claimCalls, writes } = fixture(() => blocked ? Response.json({ error: "Lecture temporairement indisponible" }, { status: 503 }) : Response.json(pending));
    await mount();
    await send();
    await vi.waitFor(() => expect(host).toHaveTextContent(accepted));
    expect(host.querySelector("[role=alert]")).toHaveTextContent("Lecture temporairement indisponible");
    expect(button(withdraw)).toBeUndefined();
    expect(button(submit)).toBeUndefined();
    expect(claimCalls()).toEqual([[route, "GET"], [route, "POST"], [route, "GET"]]);
    blocked = false;
    await click("Réessayer");
    await vi.waitFor(() => expect(button(withdraw)).toBeEnabled());
    expect(claimCalls()).toEqual([[route, "GET"], [route, "POST"], [route, "GET"], [route, "GET"]]);
    expect(writes()).toEqual([[route, "POST"]]);
  });

  it.each([true, false])("preserves an API without a claim ID (keyed POST: %s)", async keyed => {
    const { claimCalls, writes } = fixture(() => Response.json({ status: "pending" }), requestId =>
      Response.json(keyed ? { status: "pending", requestId } : { status: "pending" }));
    await mount();
    await send();
    await vi.waitFor(() => expect(button("Actualiser le statut")).toBeEnabled());
    expect(claimCalls()).toEqual([[route, "GET"], [route, "POST"], ...(keyed ? [[route, "GET"]] : [])]);
    expect(button(withdraw)).toBeUndefined();
    expect(writes()).toEqual([[route, "POST"]]);
  });

  it("does not reopen submission when the fresh read fails to find the just-acknowledged attempt", async () => {
    const { claimCalls, writes } = fixture(() => Response.json({ status: "none" }));
    await mount();
    await send();
    await vi.waitFor(() => expect(host).toHaveTextContent(accepted));
    expect(button(withdraw)).toBeUndefined();
    expect(button(submit)).toBeUndefined();
    expect(button("Actualiser le statut")).toBeEnabled();
    expect(claimCalls()).toEqual([[route, "GET"], [route, "POST"], [route, "GET"]]);
    expect(writes()).toEqual([[route, "POST"]]);
  });

  it.each([[otherViewer, listing], [viewer, otherListing]] as const)("does not start an old follow-up after a scope switch (%s)", async (account, place) => {
    let key = "";
    const posting = abortable();
    const { claimCalls, writes } = fixture(() => Response.json(pending), requestId => { key = requestId; return posting.promise; });
    await mount();
    await send();
    expect(writes()).toEqual([[route, "POST"]]);
    await mount(account, place);
    await vi.waitFor(() => expect(button(submit)).toBeEnabled());
    await act(async () => posting.finish(Response.json({ status: "pending", requestId: key })));
    expect(claimCalls()).toEqual([[route, "GET"], [route, "POST"], [claimRoute(account, place.id), "GET"]]);
    expect(button(withdraw)).toBeUndefined();
    expect(host).not.toHaveTextContent(accepted);
  });

  it("aborts the old in-flight status GET on a switch and discards a late pending ID", async () => {
    const reading = abortable();
    const { claimCalls, request, writes } = fixture(() => reading.promise);
    await mount();
    await send();
    await vi.waitFor(() => expect(claimCalls()).toHaveLength(3));
    const readOptions = request.mock.calls.filter(([path, opts]) => path === route && opts.method === "GET").at(-1)?.[1];
    expect(readOptions?.signal?.aborted).toBe(false);
    await mount(otherViewer);
    await vi.waitFor(() => expect(button(submit)).toBeEnabled());
    expect(readOptions?.signal?.aborted).toBe(true);
    await act(async () => reading.finish(Response.json(pending)));
    expect(button(withdraw)).toBeUndefined();
    expect(writes()).toEqual([[route, "POST"]]);
  });
});

describe("envoi terminé pendant la navigation", () => {
  const empty = () => Response.json({ items: [], nextAfter: null });
  const historyItem = { placeId: listing.id, name: listing.name, createdAt: "2026-12-01T15:00:00Z" };
  it.each(["vide", "en cours"])("relit uniquement l’historique du demandeur après le reçu (GET %s)", async stage => {
    const posting = abortable();
    const reading = abortable();
    let key = "";
    const history = vi.fn()
      .mockImplementationOnce(() => stage === "vide" ? empty() : reading.promise)
      .mockImplementation(() => Response.json({ items: [{ ...historyItem, status: "pending" }], nextAfter: null }));
    const { request, writes } = fixture(() => Response.json(pending), id => { key = id; return posting.promise; }, history);
    await mount();
    await send();
    await mount(viewer, listing, true);
    if (stage === "vide") await vi.waitFor(() => expect(host).toHaveTextContent("Aucune demande"));
    await vi.waitFor(() => expect(history).toHaveBeenCalledTimes(1));
    const signal = request.mock.calls.at(-1)?.[1].signal;
    await act(async () => posting.finish(Response.json({ status: "pending", requestId: key })));
    await vi.waitFor(() => expect(host).toHaveTextContent("En cours de vérification"));
    if (stage !== "vide") {
      expect(signal?.aborted).toBe(true);
      await act(async () => reading.finish(empty()));
    }
    expect(host).toHaveTextContent(listing.name);
    expect(host).not.toHaveTextContent("Aucune demande");
    expect(history).toHaveBeenCalledTimes(2);
    expect(writes()).toEqual([[route, "POST"]]);
  });

  it.each(["automatique", "manuelle"])("actualise l’historique après récupération %s du reçu exact", async mode => {
    const posting = abortable();
    const reading = abortable();
    let key = "";
    const history = vi.fn()
      .mockImplementationOnce(empty)
      .mockImplementation(() => Response.json({ items: [{ ...historyItem, status: "pending" }], nextAfter: null }));
    const receipt = vi.fn(() => reading.promise);
    if (mode === "manuelle") receipt.mockResolvedValueOnce(Response.json({}, { status: 404 }));
    const { claimCalls, writes } = fixture(() => Response.json(pending), id => { key = id; return posting.promise; }, history, receipt);
    await mount(); await send();
    const loseResponse = () => act(async () => posting.finish(Response.json({}, { status: 503 })));
    if (mode === "manuelle") {
      await loseResponse();
      await click("Actualiser le statut");
      expect(receipt).toHaveBeenCalledTimes(2);
    }
    await mount(viewer, listing, true);
    await vi.waitFor(() => expect(host).toHaveTextContent("Aucune demande"));
    if (mode === "automatique") await loseResponse();
    expect(receipt).toHaveBeenCalledTimes(mode === "automatique" ? 1 : 2);
    await act(async () => reading.finish(Response.json({ status: "pending", requestId: key })));
    await vi.waitFor(() => expect(host).toHaveTextContent("En cours de vérification"));
    expect(host).toHaveTextContent(listing.name);
    expect(history).toHaveBeenCalledTimes(2);
    expect(writes()).toEqual([[route, "POST"]]);
    expect(claimCalls()).toHaveLength(mode === "automatique" ? 2 : 3);
  });

  it.each(["autre reçu", "session modifiée"])("ne confirme rien sur un historique ouvert sans reçu exact (%s)", async stage => {
    const posting = abortable();
    const history = vi.fn(empty);
    const receipt = vi.fn(() => stage === "autre reçu"
      ? Response.json({ status: "pending", requestId: crypto.randomUUID() })
      : Response.json({ error: "Session modifiée" }, { status: 409 }));
    const { claimCalls, writes } = fixture(() => Response.json(pending), () => posting.promise, history, receipt);
    await mount(); await send();
    await mount(viewer, listing, true);
    await vi.waitFor(() => expect(host).toHaveTextContent("Aucune demande"));
    await act(async () => posting.finish(Response.json({}, { status: 503 })));
    expect(receipt).toHaveBeenCalledTimes(1);
    expect(history).toHaveBeenCalledTimes(1);
    expect(claimCalls()).toEqual([[route, "GET"], [route, "POST"]]);
    expect(writes()).toEqual([[route, "POST"]]);
    expect(host).not.toHaveTextContent("En cours de vérification");
  });

  it.each(["envoi", "reçu"])("ne poursuit pas les lectures si l’espace a été fermé pendant la réponse (%s)", async stage => {
    const posting = abortable();
    const reading = abortable();
    let key = "";
    const history = vi.fn(empty);
    const receipt = vi.fn(() => reading.promise);
    const { claimCalls, writes } = fixture(() => Response.json(pending), id => { key = id; return posting.promise; }, history, receipt);
    await mount(); await send();
    const loseResponse = () => act(async () => posting.finish(Response.json({}, { status: 503 })));
    if (stage === "reçu") await loseResponse();
    await act(async () => root.render(null));
    await mount(viewer, listing, true);
    await vi.waitFor(() => expect(host).toHaveTextContent("Aucune demande"));
    if (stage === "envoi") await loseResponse();
    await act(async () => reading.finish(Response.json({ status: "pending", requestId: key })));
    expect(receipt).toHaveBeenCalledTimes(stage === "envoi" ? 0 : 1);
    expect(history).toHaveBeenCalledTimes(1);
    expect(claimCalls()).toEqual([[route, "GET"], [route, "POST"]]);
    expect(writes()).toEqual([[route, "POST"]]);
  });

  it("actualise un détail rouvert avant la fin de l’envoi sans rejouer le POST", async () => {
    const posting = abortable();
    let key = "";
    let current = false;
    const { claimCalls, writes } = fixture(() => Response.json(current ? pending : { status: "rejected" }),
      id => { key = id; return posting.promise; }, empty);
    await mount();
    await send();
    await mount(viewer, listing, true);
    await vi.waitFor(() => expect(host).toHaveTextContent("Aucune demande"));
    await mount();
    await vi.waitFor(() => expect(host).toHaveTextContent("Votre demande n’a pas été approuvée."));
    current = true;
    await act(async () => posting.finish(Response.json({ status: "pending", requestId: key })));
    await vi.waitFor(() => expect(button(withdraw)).toBeEnabled());
    expect(host.querySelector("form")).toBeNull();
    expect(writes()).toEqual([[route, "POST"]]);
    expect(claimCalls().map(([, method]) => method)).toEqual(["GET", "POST", "GET", "GET"]);
  });
});

describe("limites de la relecture après navigation", () => {
  it.each(["approved", "rejected"])("attend la relecture pour afficher le statut %s", async status => {
    const posting = abortable();
    let key = "";
    const history = vi.fn()
      .mockImplementationOnce(() => Response.json({ items: [], nextAfter: null }))
      .mockImplementationOnce(() => Response.json({
        items: [{ placeId: listing.id, name: listing.name, status, createdAt: "2026-12-01T15:00:00Z" }], nextAfter: null,
      }));
    const { writes } = fixture(() => Response.json(pending), id => { key = id; return posting.promise; }, history);
    await mount(); await send();
    await mount(viewer, listing, true);
    await vi.waitFor(() => expect(host).toHaveTextContent("Aucune demande"));
    await act(async () => posting.finish(Response.json({ status, requestId: key })));
    await vi.waitFor(() => expect(host).toHaveTextContent(status === "approved" ? "Approuvée" : "Non approuvée"));
    expect(host).not.toHaveTextContent("Gérer cette fiche");
    expect(history).toHaveBeenCalledTimes(2);
    expect(writes()).toEqual([[route, "POST"]]);
  });

  it.each([401, 403, 409])("ne relance pas la lecture après un refus de l’historique (%s)", async code => {
    const posting = abortable();
    let key = "";
    const history = vi.fn(() => Response.json({ error: code === 409 ? "Session modifiée" : "Refus" }, { status: code }));
    const { writes } = fixture(() => Response.json(pending), id => { key = id; return posting.promise; }, history);
    await mount(); await send();
    await mount(viewer, listing, true);
    await vi.waitFor(() => expect(host).toHaveTextContent("Reconnectez-vous au compte"));
    await act(async () => posting.finish(Response.json({ status: "pending", requestId: key })));
    expect(history).toHaveBeenCalledTimes(1);
    expect(host).toHaveTextContent("Reconnectez-vous au compte");
    expect(writes()).toEqual([[route, "POST"]]);
  });

  it("ignore le reçu d’un espace fermé même si le même compte est rouvert", async () => {
    const posting = abortable();
    let key = "";
    const history = vi.fn(() => Response.json({ items: [], nextAfter: null }));
    const { writes } = fixture(() => Response.json(pending), id => { key = id; return posting.promise; }, history);
    await mount(); await send();
    await act(async () => root.render(null));
    await mount(viewer, listing, true);
    await vi.waitFor(() => expect(host).toHaveTextContent("Aucune demande"));
    await act(async () => posting.finish(Response.json({ status: "pending", requestId: key })));
    expect(history).toHaveBeenCalledTimes(1);
    expect(writes()).toEqual([[route, "POST"]]);
  });
});
