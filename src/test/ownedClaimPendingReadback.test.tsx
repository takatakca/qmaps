import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

function fixture(status: () => Response | Promise<Response>, posted?: (requestId: string) => Response | Promise<Response>) {
  let acceptedPost = false;
  const request = vi.fn(async (url: string, options: RequestInit) => {
    if ([viewer, otherViewer].some(id => url === base + listing.id + "?account=" + id))
      return Response.json({ ...listing, claimable: true });
    if (url === base + otherListing.id + "?account=" + viewer) return Response.json({ ...otherListing, claimable: true });
    if (url === route && options.method === "POST") {
      const fields = JSON.parse(String(options.body));
      expect(fields).toEqual({ ...contact, requestId: expect.any(String) });
      acceptedPost = true;
      return posted?.(fields.requestId) ?? Response.json({ status: "pending", requestId: fields.requestId });
    }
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

async function mount(account = viewer, place = listing) {
  await act(async () => root.render(<QueryClientProvider client={queryClient}><MemoryRouter
    future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <OwnedClaimDraftScope><OwnedClaim userId={account} place={place} onVerifySession={vi.fn()} /></OwnedClaimDraftScope>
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
