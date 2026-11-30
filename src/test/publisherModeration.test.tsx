import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PublisherModeration } from "@/components/account/PublisherModeration";

const queue = "/api/v1/browser/console/listing-reports";
const listing = { id: "e351bb72-6cbd-4de5-8c01-65afb1b6ff99", target_type: "business", target_id: "test-listing", details: "Premier signalement", created_at: "2026-11-30" };
const publisher = { id: "9d1f72c0-4fdc-449d-a731-baf12d9665c7", target_type: "user", target_id: "test-publisher", details: "Signalement d’éditeur encore ouvert", created_at: "2026-11-30" };
const hide = `${queue}/${listing.id}/hide`;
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
});

async function mount(fetcher: (url: string, init: RequestInit) => Promise<Response>) {
  const requests = vi.fn(fetcher);
  vi.stubGlobal("fetch", requests);
  await act(async () => root.render(
    <QueryClientProvider client={cache}><PublisherModeration userId="qa-admin" /></QueryClientProvider>,
  ));
  return () => requests.mock.calls.map(([url, options]) => [options.method, url]);
}

async function click(label: string) {
  const button = [...host.querySelectorAll("button")].find(item => item.textContent?.trim() === label);
  expect(button, label).toBeEnabled();
  await act(async () => button!.click());
}

describe("admin moderation of listing reports", () => {
  it("drops a closed report after the server conflict and reloads the other open work without retrying the decision", async () => {
    let concurrentDecision = false;
    const requests = await mount(async (url, options) => {
      if (url === queue && options.method === "GET") return Response.json(concurrentDecision ? [publisher] : [listing]);
      if (url === hide && options.method === "POST") {
        concurrentDecision = true;
        return Response.json({ error: "Signalement déjà traité" }, { status: 409 });
      }
      throw new Error("Unexpected moderation request");
    });
    await vi.waitFor(() => expect(host).toHaveTextContent(listing.details));
    await click("Masquer la fiche");
    await click("Confirmer");
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Signalement déjà traité"));
    await vi.waitFor(() => expect(host).toHaveTextContent(publisher.details));
    expect(host).not.toHaveTextContent(listing.details);
    expect(host).not.toHaveTextContent("Confirmer");
    expect(requests()).toEqual([["GET", queue], ["POST", hide], ["GET", queue]]);
  });

  it("does not turn an authorization refusal into a completed decision", async () => {
    const requests = await mount(async (url, options) => {
      if (url === queue && options.method === "GET") return Response.json([listing]);
      if (url === hide && options.method === "POST") return Response.json({ error: "Accès propriétaire requis" }, { status: 403 });
      throw new Error("Unexpected moderation request");
    });
    await vi.waitFor(() => expect(host).toHaveTextContent(listing.details));
    await click("Masquer la fiche");
    await click("Confirmer");
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("Accès propriétaire requis");
    expect(host).toHaveTextContent(listing.details);
    expect(requests()).toEqual([["GET", queue], ["POST", hide]]);
  });

  it("allows a failed display to retry the read without making a moderation decision", async () => {
    let failed = false;
    const requests = await mount(async (url, options) => {
      if (url !== queue || options.method !== "GET") throw new Error("Unexpected moderation request");
      if (failed) return Response.json([publisher]);
      failed = true;
      return Response.json({ error: "Service indisponible" }, { status: 503 });
    });
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Service indisponible"));
    await click("Réessayer de charger les signalements");
    await vi.waitFor(() => expect(host).toHaveTextContent(publisher.details));
    expect(requests()).toEqual([["GET", queue], ["GET", queue]]);
  });
});
