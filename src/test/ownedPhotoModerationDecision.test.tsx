import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PhotoModeration from "@/components/account/PhotoModeration";

const owner = "8cf5a25f-4630-4414-bfdf-000000000011";
const photo = { id: "2d08ed5b-d599-49fe-a119-60386d88c0a4", name: "Commerce de recette", reports: 2 };
const resource = "/api/v1/browser/console/photo-reports";
const account = "?account=" + owner;
const queue = resource + account;
const decide = (action: string) => `${resource}/${photo.id}/${action}${account}`;
const initial = () => Response.json([photo]);
const empty = () => Response.json([]);
const unconfirmed = "La décision n’a pas été confirmée. Vérifiez la file avant de réessayer.";
const retry = "Réessayer de charger les photos signalées";
let root: Root;
let host: HTMLDivElement;
let cache: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  notifyManager.setNotifyFunction(callback => act(callback));
});

afterEach(() => {
  act(() => root.unmount());
  cache.clear();
  host.remove();
  notifyManager.setNotifyFunction(callback => callback());
  vi.unstubAllGlobals();
});

const button = (label: string) => [...host.querySelectorAll("button")].find(item => item.textContent === label);
async function click(label: string) {
  await vi.waitFor(() => expect(button(label)).toBeEnabled());
  await act(async () => button(label)!.click());
}

async function open() {
  await act(async () => root.render(
    <QueryClientProvider client={cache}><PhotoModeration userId={owner} /></QueryClientProvider>,
  ));
}

describe("native console photo decision receipts", () => {
  it.each([404, 408, 409, 503, 200, 201])("relists without claiming a removal after HTTP %s", async status => {
    let posted = false;
    const action = decide("remove");
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (url === queue && options.method === "GET") return posted ? empty() : initial();
      if (url === action && options.method === "POST") {
        posted = true;
        return Response.json(status < 300 ? { ok: true } : { error: "Réponse de recette" }, { status });
      }
      throw new Error("Unexpected fixture route");
    });
    vi.stubGlobal("fetch", request);
    await open();
    await click("Retirer la photo");
    await click("Confirmer le retrait");
    await vi.waitFor(() => expect(host).toHaveTextContent("Aucun signalement en attente."));
    expect(host).toHaveTextContent(unconfirmed);
    expect(host).not.toHaveTextContent("Photo retirée");
    expect(host).not.toHaveTextContent("Signalement classé");
    expect(request.mock.calls.map(([url, options]) => [url, options.method])).toEqual([
      [queue, "GET"], [action, "POST"], [queue, "GET"],
    ]);
  });

  it("confirms the exact 204 even if its first follow-up read is unavailable", async () => {
    const action = decide("dismiss");
    let gets = 0;
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (url === queue) return [initial, () => Response.json({ error: "Lecture indisponible" }, { status: 503 }), empty][gets++]();
      if (url === action && options.method === "POST") return new Response(null, { status: 204 });
      throw new Error("Unexpected fixture route");
    });
    vi.stubGlobal("fetch", request);
    await open();
    await click("Conserver la photo");
    await vi.waitFor(() => expect(host).toHaveTextContent("Lecture indisponible"));
    expect(host).toHaveTextContent("Signalement classé");
    await click(retry);
    await vi.waitFor(() => expect(host).toHaveTextContent("Aucun signalement en attente."));
    expect(request.mock.calls.filter(([, options]) => options.method === "POST")).toHaveLength(1);
  });

  it("remains unconfirmed if the reread is malformed, then restores the queue with a GET only", async () => {
    const action = decide("remove");
    let gets = 0;
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (url === queue) return [initial, () => Response.json({ notAQueue: [] }), initial][gets++]();
      if (url === action && options.method === "POST") throw new TypeError("Connection lost");
      throw new Error("Unexpected fixture route");
    });
    vi.stubGlobal("fetch", request);
    await open();
    await click("Retirer la photo");
    await click("Confirmer le retrait");
    await vi.waitFor(() => expect(button(retry)).toBeEnabled());
    expect(host).not.toHaveTextContent("Aucun signalement en attente.");
    expect(host).toHaveTextContent(unconfirmed);
    expect(button("Confirmer le retrait")).toBeUndefined();
    await click(retry);
    await vi.waitFor(() => expect(button("Retirer la photo")).toBeEnabled());
    expect(host).not.toHaveTextContent("Photo retirée");
    expect(request.mock.calls.map(([url, options]) => [url, options.method])).toEqual([
      [queue, "GET"], [action, "POST"], [queue, "GET"], [queue, "GET"],
    ]);
  });

  it.each([[401, "Connexion requise"], [403, "Accès propriétaire requis"], [409, "Session modifiée"]] as const)(
    "does not replay or automatically reread an explicit permission failure (%s)", async (status, error) => {
    const action = decide("dismiss");
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (url === queue) return initial();
      if (url === action && options.method === "POST") return Response.json({ error }, { status });
      throw new Error("Unexpected fixture route");
    });
    vi.stubGlobal("fetch", request);
    await open();
    await click("Conserver la photo");
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent(error));
    expect(host).not.toHaveTextContent(unconfirmed);
    expect(host).not.toHaveTextContent("Signalement classé");
    expect(button("Conserver la photo")).toBeUndefined();
    expect(host.querySelector("img")).toBeNull();
    expect(request.mock.calls.map(([url, options]) => [url, options.method])).toEqual([[queue, "GET"], [action, "POST"]]);
  });
});
