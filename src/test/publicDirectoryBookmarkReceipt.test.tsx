import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { focusManager, notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DirectoryBookmark from "@/components/business/DirectoryBookmark";

const toast = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast }) }));

const first = "50505050-a0a0-4a0a-8a0a-505050501001";
const second = "50505050-b0b0-4b0b-8b0b-505050501002";
const place = { id: "cec8ebda-b55d-4539-a718-191339c10439", name: "Commerce de recette", city: "Montréal" };
const bookmarkPath = `/api/v1/browser/places/${place.id}/bookmark`;
const button = () => host.querySelector<HTMLButtonElement>("button")!;

let root: Root;
let host: HTMLDivElement;
let cache: QueryClient;
let account: string;
let saved: boolean;
let reads: number;
let write: (url: URL, method: string) => Response;
let requests: { url: URL; method: string }[];
let heldAccount: Promise<Response> | undefined;
let heldBookmarks: Promise<Response> | undefined;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  toast.mockReset();
  account = first;
  saved = false;
  reads = 0;
  requests = [];
  heldAccount = heldBookmarks = undefined;
  write = () => new Response(null, { status: 204 });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  notifyManager.setNotifyFunction(callback => act(callback));
  vi.stubGlobal("fetch", async (source: string, init: RequestInit) => {
    const url = new URL(source, "https://qmaps.invalid");
    const method = init.method ?? "GET";
    requests.push({ url, method });
    if (method === "GET" && url.pathname === "/api/v1/browser/me") {
      if (heldAccount) return heldAccount;
      return Response.json({ id: account, handle: "recette", roles: ["user"] });
    }
    if (method === "GET" && url.pathname === "/api/v1/browser/me/bookmarks") {
      reads++;
      expect(url.searchParams.get("account")).toBe(account);
      if (heldBookmarks) return heldBookmarks;
      return Response.json(saved ? [place] : []);
    }
    if (["PUT", "DELETE"].includes(method) && url.pathname === bookmarkPath) return write(url, method);
    throw new Error("Unexpected synthetic request");
  });
});

afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  cache.clear();
  focusManager.setFocused(undefined);
  host.remove();
  notifyManager.setNotifyFunction(callback => callback());
  vi.unstubAllGlobals();
});

async function open() {
  await act(async () => root.render(
    <QueryClientProvider client={cache}>
      <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <DirectoryBookmark id={place.id} className="recette" />
      </MemoryRouter>
    </QueryClientProvider>,
  ));
  await vi.waitFor(() => expect(button()).toBeEnabled());
}

const writes = () => requests.filter(({ method }) => method !== "GET");

describe("reçus des favoris sur une carte publique", () => {
  it.each([first, second])("neutralise le favori pendant le retour sur la page avant de relire le compte %s", async next => {
    saved = true;
    await open();
    expect(button()).toHaveAttribute("aria-pressed", "true");
    const before = requests.length;
    account = next;
    saved = false;
    let finishAccount!: (response: Response) => void;
    let finishBookmarks!: (response: Response) => void;
    heldAccount = new Promise(resolve => { finishAccount = resolve; });
    heldBookmarks = new Promise(resolve => { finishBookmarks = resolve; });
    await act(async () => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });

    await vi.waitFor(() => expect(button()).toHaveAttribute("aria-pressed", "false"));
    expect(button()).toBeDisabled();
    expect(button()).toHaveAttribute("aria-busy", "true");
    expect(requests.slice(before).map(({ url, method }) => [url.pathname, method])).toEqual([["/api/v1/browser/me", "GET"]]);

    await act(async () => finishAccount(Response.json({ id: next, handle: "recette", roles: ["user"] })));
    await vi.waitFor(() => expect(reads).toBe(2));
    expect(button()).toHaveAttribute("aria-pressed", "false");
    expect(button()).toBeDisabled();
    expect(requests.at(-1)?.url.searchParams.get("account")).toBe(next);

    await act(async () => finishBookmarks(Response.json([])));
    await vi.waitFor(() => expect(button()).toBeEnabled());
    expect(button()).toHaveAttribute("aria-label", "Enregistrer");
    expect(button()).toHaveAttribute("aria-pressed", "false");
    expect(writes()).toHaveLength(0);
    expect(requests.slice(before).map(({ url }) => [url.pathname, url.searchParams.get("account")])).toEqual([
      ["/api/v1/browser/me", null], ["/api/v1/browser/me/bookmarks", next],
    ]);
  });

  it("exige une relecture explicite après un faux succès JSON avant une autre écriture", async () => {
    write = () => {
      saved = true; // The response did not prove the simulated commit.
      return Response.json({ unexpected: true });
    };
    await open();
    expect(button()).toHaveAttribute("aria-label", "Enregistrer");
    await act(async () => button().click());
    await vi.waitFor(() => expect(button()).toHaveAttribute("aria-label", "Vérifier les favoris"));
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Modification du favori non confirmée" }));
    expect(button()).toHaveAttribute("aria-pressed", "false");
    expect(reads).toBe(1);
    expect(writes()).toHaveLength(1);
    expect(writes()[0].method).toBe("PUT");
    expect(writes()[0].url.searchParams.get("account")).toBe(first);

    await act(async () => button().click());
    await vi.waitFor(() => expect(button()).toHaveAttribute("aria-label", "Retirer des favoris"));
    expect(button()).toHaveAttribute("aria-pressed", "true");
    expect(reads).toBe(2);
    expect(writes()).toHaveLength(1);
  });

  it("accepte un 204 sur le retrait exact lié au compte puis relit le favori", async () => {
    saved = true;
    write = () => { saved = false; return new Response(null, { status: 204 }); };
    await open();
    expect(button()).toHaveAttribute("aria-label", "Retirer des favoris");
    await act(async () => button().click());
    await vi.waitFor(() => expect(button()).toHaveAttribute("aria-label", "Enregistrer"));
    expect(writes()).toHaveLength(1);
    expect(writes()[0].method).toBe("DELETE");
    expect(writes()[0].url.searchParams.get("account")).toBe(first);
    expect(reads).toBe(2);
    expect(toast).not.toHaveBeenCalled();
  });

  it("reprend la lecture explicite après un reçu et une première vérification suspendus", async () => {
    const stalledReceipt = () => new Response(new ReadableStream(), { headers: { "Content-Type": "application/json" } });
    write = () => {
      saved = true;
      return stalledReceipt();
    };
    await open();
    vi.useFakeTimers();
    await act(async () => { button().click(); });
    expect(writes()).toHaveLength(1);
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    await vi.waitFor(() => expect(button()).toHaveAttribute("aria-label", "Vérifier les favoris"));
    expect(button()).toBeEnabled();
    expect(button()).toHaveAttribute("aria-pressed", "false");
    expect(reads).toBe(1);

    heldBookmarks = Promise.resolve(stalledReceipt());
    await act(async () => { button().click(); });
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    await vi.waitFor(() => expect(button()).toBeEnabled());
    expect(button()).toHaveAttribute("aria-label", "Vérifier les favoris");
    expect(reads).toBe(2);
    expect(writes()).toHaveLength(1);

    heldBookmarks = undefined;
    await act(async () => { button().click(); });
    await vi.waitFor(() => expect(button()).toHaveAttribute("aria-label", "Retirer des favoris"));
    expect(button()).toHaveAttribute("aria-pressed", "true");
    expect(reads).toBe(3);
    expect(writes()).toHaveLength(1);
    expect(requests.filter(({ url }) => url.pathname.endsWith("/me/bookmarks")).map(({ url }) => url.searchParams.get("account")))
      .toEqual([first, first, first]);
  });

  it("rend le contrôle disponible sans écrire si le compte tarde à répondre", async () => {
    await open();
    vi.useFakeTimers();
    heldAccount = new Promise(() => {});
    await act(async () => { button().click(); });
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    await vi.waitFor(() => expect(button()).toHaveAttribute("aria-label", "Vérifier les favoris"));
    expect(button()).toBeEnabled();
    expect(writes()).toEqual([]);

    heldAccount = undefined;
    await act(async () => { button().click(); });
    await vi.waitFor(() => expect(button()).toHaveAttribute("aria-label", "Enregistrer"));
    expect(writes()).toEqual([]);
  });

  it("ne transmet aucune écriture si la session change avant la confirmation du compte", async () => {
    await open();
    account = second;
    await act(async () => button().click());
    await vi.waitFor(() => expect(reads).toBe(2));
    await vi.waitFor(() => expect(button()).toBeEnabled());
    expect(writes()).toEqual([]);
    expect(requests.at(-1)?.url.searchParams.get("account")).toBe(second);
  });

  it("revérifie d’abord le compte si la session a changé entre le contrôle et un refus", async () => {
    write = () => {
      account = second;
      return Response.json({ error: "Session modifiée" }, { status: 409 });
    };
    await open();
    await act(async () => button().click());
    await vi.waitFor(() => expect(button()).toHaveAttribute("aria-label", "Vérifier les favoris"));
    await act(async () => { button().click(); button().click(); });
    await vi.waitFor(() => expect(reads).toBe(2));
    await vi.waitFor(() => expect(button()).toHaveAttribute("aria-label", "Enregistrer"));
    expect(writes()).toHaveLength(1);
    expect(requests.filter(({ url }) => url.pathname.endsWith("/me")).map(({ method }) => method)).toEqual(["GET", "GET", "GET"]);
    expect(requests.filter(({ url }) => url.pathname.endsWith("/me/bookmarks")).map(({ url }) => url.searchParams.get("account"))).toEqual([first, second]);
  });
});
