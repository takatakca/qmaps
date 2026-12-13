import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import Collections from "@/pages/Collections";

type Draft = { id: string; name: string; isPublic: boolean };
const receipt = vi.hoisted(() => ({
  account: "qa-collection-owner",
  toast: vi.fn(),
  post: vi.fn(),
  lookup: vi.fn(),
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: receipt.account } }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: receipt.toast }) }));
vi.mock("@/components/BottomNav", () => ({ default: () => null }));
vi.mock("@/components/Seo", () => ({ default: () => null }));
// CollectionContents (imported by the page) pulls in BookmarkButton, which is
// still on the Classic client; stub it so this suite stays off Supabase.
vi.mock("@/components/business/BookmarkButton", () => ({ default: () => null }));
vi.mock("@/hooks/useRecommendedBusinesses", () => ({ useRecommendedBusinesses: () => ({
  becauseYouLiked: [], recommended: [], loading: false, retryUnavailable: undefined,
}) }));

// Build the server-shaped receipt from a create body; the gateway supplies the
// owner id from the session, so the posted body never carries user_id.
const asReceipt = (body: Draft, status = 200) =>
  Response.json({ id: body.id, user_id: receipt.account, name: body.name, is_public: body.isPublic }, { status });
const absent = () => Response.json({ error: "Collection introuvable" }, { status: 404 });

function stubFetch() {
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    const method = init?.method ?? "GET";
    if (path.endsWith("/api/v1/browser/me/collections") && method === "POST")
      return receipt.post(JSON.parse(String(init!.body)));
    if (path.endsWith("/api/v1/browser/collections") && method === "GET") return Response.json([]);
    if (path.endsWith("/api/v1/browser/me/collections") && method === "GET")
      return Response.json({ bookmarkCount: 0, bookmarkPreview: null, own: [] });
    const owned = path.match(/\/api\/v1\/browser\/me\/collections\/([0-9a-f-]{36})$/);
    if (owned && method === "GET") return receipt.lookup(owned[1]);
    return Response.json([]);
  });
}

let host: HTMLElement;
let root: Root;
let cache: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  receipt.post.mockReset().mockResolvedValue(Response.json({}, { status: 200 }));
  receipt.lookup.mockReset().mockResolvedValue(absent());
  receipt.toast.mockReset();
  receipt.account = "qa-collection-owner";
  stubFetch();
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

async function open() {
  await act(async () => root.render(<QueryClientProvider client={cache}>
    <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><Collections /></MemoryRouter>
  </QueryClientProvider>));
}

const input = () => host.querySelector("input")!;
const button = (text: string) => [...host.querySelectorAll("button")].find(item => item.textContent?.trim() === text);
async function fill(text: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input(), text);
    input().dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function click(text: string) {
  const action = button(text);
  expect(action, text).toBeEnabled();
  await act(async () => action!.click());
}

it("preserves the collection when the create reply is not confirmed and checks only its exact ID and owner", async () => {
  await open();
  await fill("Listes de Montréal");
  await click("CRÉER");
  expect(input()).toHaveValue("Listes de Montréal");
  expect(host).toHaveTextContent("La création n’a pas été confirmée");
  const draft = receipt.post.mock.calls[0][0] as Draft;
  expect(draft).toMatchObject({ id: expect.stringMatching(/^[0-9a-f-]{36}$/), name: "Listes de Montréal", isPublic: false });
  receipt.lookup.mockResolvedValue(asReceipt(draft));
  await click("Vérifier la collection");
  expect(receipt.post).toHaveBeenCalledOnce();
  expect(receipt.lookup).toHaveBeenCalledExactlyOnceWith(draft.id);
  expect(input()).toHaveValue("");
});

it("requires a verified absence before retrying, then reuses the same collection ID", async () => {
  await open();
  await fill("Adresses de Québec");
  await click("CRÉER");
  expect(button("CRÉER")).toBeDisabled();
  await click("Vérifier la collection");
  expect(host).toHaveTextContent("Aucune collection trouvée pour cette tentative");
  receipt.post.mockImplementation(async (body: Draft) => asReceipt(body));
  await click("CRÉER");
  expect(receipt.post).toHaveBeenCalledTimes(2);
  expect(receipt.post.mock.calls[0][0]).toEqual(receipt.post.mock.calls[1][0]);
  expect(input()).toHaveValue("");
});

it("accepts only the matching create receipt and ignores a repeated click while it is pending", async () => {
  let finish!: (value: Response) => void;
  receipt.post.mockReturnValue(new Promise(resolve => { finish = resolve; }));
  await open();
  await fill("Cuisine locale");
  const action = button("CRÉER")!;
  await act(async () => { action.click(); action.click(); });
  expect(receipt.post).toHaveBeenCalledOnce();
  await act(async () => finish(asReceipt(receipt.post.mock.calls[0][0] as Draft)));
  expect(input()).toHaveValue("");
});

it("lets the customer correct a verified absent draft without creating a second identity", async () => {
  await open();
  await fill("Nom déjà pris");
  await click("CRÉER");
  await click("Vérifier la collection");
  expect(input()).toBeEnabled();
  await fill("Nouveau nom");
  receipt.post.mockImplementation(async (body: Draft) => asReceipt(body));
  await click("CRÉER");
  expect(receipt.post.mock.calls[1][0]).toMatchObject({
    id: receipt.post.mock.calls[0][0].id, name: "Nouveau nom",
  });
  expect(input()).toHaveValue("");
});
