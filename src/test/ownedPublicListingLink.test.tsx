import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnedPublicListingLink from "@/components/account/OwnedPublicListingLink";

const place = "a1000000-0000-4000-8000-000000000001";
const other = "b1000000-0000-4000-8000-000000000002";
const endpoint = "/api/v1/browser/places/" + place;
const canonical = "/business/" + place + "?annuaire=qmaps";
let host: HTMLDivElement;
let root: Root;
let cache: QueryClient;

async function render(viewer = "qa-merchant") {
  await act(async () => root.render(<QueryClientProvider client={cache}>
    <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <OwnedPublicListingLink place={place} viewer={viewer} />
    </MemoryRouter>
  </QueryClientProvider>));
}
async function settle() {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  notifyManager.setNotifyFunction(callback => { act(callback); });
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  cache.clear();
  host.remove();
  notifyManager.setNotifyFunction(callback => { callback(); });
  vi.unstubAllGlobals();
});

describe("the merchant's link to the exact public storefront", () => {
  it("lets the merchant retry a stalled guest body without using the signed-in account", async () => {
    vi.useFakeTimers();
    const stalled = Response.json({ id: place });
    vi.spyOn(stalled, "json").mockReturnValueOnce(new Promise(() => {}));
    const request = vi.fn().mockResolvedValueOnce(stalled).mockResolvedValueOnce(Response.json({ id: place }));
    vi.stubGlobal("fetch", request);
    await render();
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(host).toHaveTextContent("La visibilité publique de cette fiche n’a pas pu être vérifiée.");
    expect(host.querySelector("a")).toBeNull();
    expect(request.mock.calls[0][1].signal.aborted).toBe(true);
    await act(async () => host.querySelector("button")!.click());
    await act(async () => vi.advanceTimersByTimeAsync(50));
    expect(host.querySelector("a")).toHaveAttribute("href", canonical);
    expect(request.mock.calls.map(([url, init]) => [url, init.method, init.credentials, init.redirect]))
      .toEqual([[endpoint, "GET", "omit", "error"], [endpoint, "GET", "omit", "error"]]);
  });

  it("verifies the guest route once and opens the canonical listing without discarding edits", async () => {
    const request = vi.fn(async () => Response.json({ id: place }));
    vi.stubGlobal("fetch", request);
    await render();
    await vi.waitFor(() => expect(host.querySelector("a")).toHaveAttribute("href", canonical));
    expect(host.querySelector("a")).toHaveAttribute("target", "_blank");
    expect(host.querySelector("a")).toHaveAttribute("rel", "noopener noreferrer");
    expect(request).toHaveBeenCalledExactlyOnceWith(endpoint, expect.objectContaining({
      method: "GET", credentials: "omit", cache: "no-store", redirect: "error",
      headers: { Accept: "application/json" }, signal: expect.any(AbortSignal),
    }));
  });

  it.each([
    ["unpublished", () => Response.json({ error: "Introuvable" }, { status: 404 })],
    ["temporarily unavailable", () => Response.json({ error: "Service indisponible" }, { status: 503 })],
    ["SPA shell", () => new Response("<!doctype html>", { headers: { "Content-Type": "text/html" } })],
    ["mismatched ID", () => Response.json({ id: other })],
    ["invalid JSON", () => new Response("{", { headers: { "Content-Type": "application/json" } })],
  ])("does not show a public link when the result is %s", async (_label, response) => {
    const request = vi.fn(async () => response());
    vi.stubGlobal("fetch", request);
    await render();
    await settle();
    expect(request).toHaveBeenCalledTimes(1);
    expect(host.querySelector("a")).toBeNull();
  });

  it("rechecks a temporarily unavailable storefront without treating it as a private listing", async () => {
    const request = vi.fn()
      .mockResolvedValueOnce(Response.json({ error: "Service indisponible" }, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ id: place }));
    vi.stubGlobal("fetch", request);
    await render();
    await vi.waitFor(() => expect(host).toHaveTextContent("La visibilité publique de cette fiche n’a pas pu être vérifiée."));
    expect(host).not.toHaveTextContent("Cette fiche n’est pas accessible au public.");
    expect(host.querySelector("a")).toBeNull();
    const retry = host.querySelector<HTMLButtonElement>("button")!;
    await act(async () => retry.click());
    await vi.waitFor(() => expect(host.querySelector("a")).toHaveAttribute("href", canonical));
    expect(request).toHaveBeenCalledTimes(2);
    expect(request).toHaveBeenLastCalledWith(endpoint, expect.objectContaining({ method: "GET", credentials: "omit", cache: "no-store" }));
  });

  it("suspends a previous public link during a fresh check and only uses a confirmed native 404 as nonpublic", async () => {
    let finish!: (value: Response) => void;
    const pending = new Promise<Response>(resolve => { finish = resolve; });
    const request = vi.fn().mockResolvedValueOnce(Response.json({ id: place })).mockReturnValueOnce(pending);
    vi.stubGlobal("fetch", request);
    await render();
    await vi.waitFor(() => expect(host.querySelector("a")).toHaveAttribute("href", canonical));
    let reread!: Promise<void>;
    await act(async () => { reread = cache.refetchQueries({ queryKey: ["qmaps-owned-public-listing", "qa-merchant", place], exact: true }); });
    await vi.waitFor(() => expect(host).toHaveTextContent("Vérification de la fiche publique…"));
    expect(host.querySelector("a")).toBeNull();
    await act(async () => { finish(Response.json({ error: "Introuvable" }, { status: 404 })); await reread; });
    await vi.waitFor(() => expect(host).toHaveTextContent("Cette fiche n’est pas accessible au public."));
    expect(host.querySelector("a")).toBeNull();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("does not reuse a previous viewer's proof while another account loads", async () => {
    let resolveOther!: (response: Response) => void;
    const pending = new Promise<Response>(resolve => { resolveOther = resolve; });
    const request = vi.fn().mockResolvedValueOnce(Response.json({ id: place })).mockReturnValueOnce(pending);
    vi.stubGlobal("fetch", request);
    await render();
    await vi.waitFor(() => expect(host.querySelector("a")).toHaveAttribute("href", canonical));
    await render("qa-other");
    expect(host.querySelector("a")).toBeNull();
    await act(async () => resolveOther(Response.json({ error: "Introuvable" }, { status: 404 })));
    expect(request).toHaveBeenCalledTimes(2);
    expect(host.querySelector("a")).toBeNull();
  });
});
