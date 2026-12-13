import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import { useCollections } from "@/hooks/useCollections";

const state = vi.hoisted(() => ({ userId: null as string | null, calls: [] as string[] }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: state.userId ? { id: state.userId } : null }) }));

function mockFetch() {
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    expect(init?.method ?? "GET").toBe("GET");
    state.calls.push(path);
    if (path.endsWith("/api/v1/browser/collections")) {
      return new Response(JSON.stringify([
        { id: "pub", name: "Liste publique", is_public: true, items_count: 17, preview_image: null },
      ]), { headers: { "content-type": "application/json" } });
    }
    if (path.endsWith("/api/v1/browser/me/collections")) {
      return new Response(JSON.stringify({
        bookmarkCount: 26, bookmarkPreview: null,
        own: [{ id: "own", name: "Liste personnelle", is_public: false, items_count: 5, preview_image: null }],
      }), { headers: { "content-type": "application/json" } });
    }
    throw new Error("Unexpected fetch " + path);
  });
}

it("loads only public collections for signed-out visitors and scopes the owner summary to the account", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  mockFetch();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const element = document.createElement("div");
  const root = createRoot(element);
  function Summary() {
    const { loading, bookmarkCount, customCollections, publicCollections } = useCollections();
    if (loading) return <p>Chargement</p>;
    return <p>{publicCollections[0]?.name} {publicCollections[0]?.items_count} {customCollections[0]?.name} {bookmarkCount}</p>;
  }
  async function render() {
    await act(async () => root.render(<QueryClientProvider client={client}><Summary /></QueryClientProvider>));
    await vi.waitFor(async () => {
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
      expect(element.textContent).not.toContain("Chargement");
    });
  }
  try {
    await render();
    expect(element.textContent).toContain("Liste publique 17");
    // A signed-out visitor only reads the public list, never the owner summary.
    expect(state.calls.some(p => p.endsWith("/api/v1/browser/collections"))).toBe(true);
    expect(state.calls.some(p => p.endsWith("/api/v1/browser/me/collections"))).toBe(false);

    state.userId = "test-client";
    state.calls.length = 0;
    await render();
    expect(element.textContent).toContain("Liste personnelle 26");
    expect(state.calls.some(p => p.endsWith("/api/v1/browser/me/collections"))).toBe(true);

    state.userId = null;
    await render();
    expect(element.textContent).not.toContain("Liste personnelle");
  } finally {
    act(() => root.unmount());
    client.clear();
    state.userId = null;
    state.calls.length = 0;
    vi.unstubAllGlobals();
  }
});
