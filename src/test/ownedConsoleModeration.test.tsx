import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { notifyManager, QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnedWorkspace from "@/pages/OwnedWorkspace";

const api = "/api/v1/browser/";
const owner = { id: "qa-owner", handle: "qa-owner", roles: ["admin"] };
const photo = { id: "b962bb74-d5d0-4d10-bfe3-cc48d86c7782", name: "Commerce de recette", reports: 1 };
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
  notifyManager.setNotifyFunction(callback => { callback(); });
  host.remove();
  vi.unstubAllGlobals();
});

async function openConsole(roles: string[], consoleStatus = 200, photos: (typeof photo)[] = [], fixture?: {
  read?: (url: string) => Response | undefined;
  sibling?: React.ReactNode;
}) {
  const request = vi.fn(async (url: string, options?: RequestInit) => {
    expect(options?.method ?? "GET").toBe("GET");
    const response = fixture?.read?.(url);
    if (response) return response;
    if (url === api + "me") return Response.json({ ...owner, roles });
    if (url === "/qmaps-release.json") return Response.json({ sha: "a".repeat(40) });
    if (url === api + "console") return consoleStatus === 200
      ? Response.json({ places: 1, accounts: 1, media: 0, database: "PostgreSQL" })
      : Response.json({ error: "Accès propriétaire requis" }, { status: consoleStatus });
    if (url === api + "console/listing-reports") return Response.json([
      { id: "qa-report", target_type: "business", target_id: "qa-place", details: "Signalement de recette", created_at: "2026-11-27" },
    ]);
    if (url === api + "console/photo-reports") return Response.json(photos);
    if (url === api + "console/closures") return Response.json([]);
    if (url === api + "console/claims?account=" + owner.id) return Response.json({ error: "Introuvable" }, { status: 404 });
    throw new Error("Unexpected request in the owned console test");
  });
  vi.stubGlobal("fetch", request);
  await act(async () => root.render(
    <QueryClientProvider client={cache}>
      <MemoryRouter initialEntries={["/console"]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <OwnedWorkspace />
        {fixture?.sibling}
      </MemoryRouter>
    </QueryClientProvider>,
  ));
  return () => request.mock.calls.map(([url]) => url).filter(url => url.startsWith(api));
}

describe("owned console moderation navigation", () => {
  it("links the authorized owner to the existing report queues without leaving the console", async () => {
    const reads = await openConsole(owner.roles);
    await vi.waitFor(() => expect(host.querySelector("#moderation")).toHaveTextContent("Signalement de recette"));
    const link = host.querySelector('a[href="#moderation"]');
    const section = host.querySelector("#moderation");
    expect(link).toHaveTextContent("Signalements et modération");
    expect(section).toHaveAccessibleName("Modération de l’annuaire QMAPS");
    expect(section).toHaveAttribute("tabindex", "-1");
    expect(link!.compareDocumentPosition(section!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(section).toHaveTextContent("Masquer la fiche");
    expect(section).toHaveTextContent("Photos signalées");
    expect(host.querySelector('a[href="/admin"]')).toBeNull();
    expect(reads()).toEqual(expect.arrayContaining([api + "console/listing-reports", api + "console/photo-reports"]));
    await vi.waitFor(() => expect(reads()).toContain(api + "console/claims?account=" + owner.id));
    expect(host).not.toHaveTextContent("Demandes de gestion des fiches");
  });

  it("does not request the console or report queues for a non-admin account", async () => {
    const reads = await openConsole(["user"]);
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Accès propriétaire requis"));
    expect(host.querySelector("#moderation")).toBeNull();
    expect(reads()).toEqual([api + "me"]);
  });

  it("does not show or request queues if the API refuses the owner", async () => {
    const reads = await openConsole(owner.roles, 403);
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Accès propriétaire requis"));
    expect(host.querySelector("#moderation")).toBeNull();
    expect(host.querySelector('a[href="#moderation"]')).toBeNull();
    expect(reads()).toEqual([api + "me", api + "console"]);
  });

  it("refreshes every active administration queue as well as the counts, without refreshing unrelated data", async () => {
    let newReport = false;
    const otherOwner = vi.fn(async () => "other account");
    const publicCatalogue = vi.fn(async () => "public directory");
    function OtherReads() {
      useQuery({ queryKey: ["qmaps-admin", "another-admin", "overview"], queryFn: otherOwner });
      useQuery({ queryKey: ["public-catalogue"], queryFn: publicCatalogue });
      return null;
    }
    const reads = await openConsole(owner.roles, 200, [], {
      sibling: <OtherReads />,
      read: url => newReport && url === api + "console/listing-reports" ? Response.json([
        { id: "new-report", target_type: "business", target_id: "new-place", details: "Nouveau signalement de recette", created_at: "2026-11-30" },
      ]) : undefined,
    });
    await vi.waitFor(() => expect(host).toHaveTextContent("Signalement de recette"));
    const paths = ["console", "console/listing-reports", "console/photo-reports", "console/closures", "console/claims?account=" + owner.id];
    await vi.waitFor(() => expect(reads()).toEqual(expect.arrayContaining(paths.map(path => api + path))));
    const refresh = () => [...host.querySelectorAll("button")].find(button => button.textContent === "Actualiser");
    await vi.waitFor(() => expect(refresh()).toBeEnabled());

    newReport = true;
    await act(async () => refresh()!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Nouveau signalement de recette"));
    for (const path of paths) expect(reads().filter(url => url === api + path)).toHaveLength(2);
    expect(reads().filter(url => url === api + "me")).toHaveLength(1);
    expect(otherOwner).toHaveBeenCalledTimes(1);
    expect(publicCatalogue).toHaveBeenCalledTimes(1);
  });

  it("transitions a failed public image to a private account-scoped preview without taking any action", async () => {
    const reads = await openConsole(owner.roles, 200, [photo]);
    const image = () => host.querySelector<HTMLImageElement>('img[alt="Photo signalée de Commerce de recette"]');
    await vi.waitFor(() => expect(image()).toHaveAttribute("src", "/api/v1/photos/" + photo.id));

    await act(async () => image()!.dispatchEvent(new Event("error")));
    expect(image()).toHaveAttribute("src", api + "console/photo-reports/" + photo.id + "/preview?account=" + owner.id);

    await act(async () => image()!.dispatchEvent(new Event("error")));
    expect(image()).toBeNull();
    expect(host).toHaveTextContent("Impossible d’afficher la photo signalée");
    expect(host).toHaveTextContent("Conserver la photo");
    expect(reads()).toContain(api + "console/photo-reports");
  });
});
