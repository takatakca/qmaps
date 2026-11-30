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
  cache.clear();
  host.remove();
  notifyManager.setNotifyFunction(callback => { callback(); });
  vi.unstubAllGlobals();
});

describe("the merchant's link to the exact public storefront", () => {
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
