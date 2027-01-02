import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClaimQueue } from "@/components/account/OwnedClaims";

const admin = "1c94d892-3bc2-5237-99a2-71502232c0cc";
const row = {
  id: "780b1e80-27f4-4922-8629-1ea7dd0324f3", placeId: "1944a6d1-a00d-49b9-84b0-c480074e3f26",
  placeName: "Fiche de recette", contactName: "Demandeur de recette", email: "contact@example.invalid",
  message: "Cette demande de recette ne concerne aucune fiche réelle.", createdAt: "2026-12-02T01:00:00Z",
};
const queue = "/api/v1/browser/console/claims";
const account = "?account=" + admin;
const receipt = queue + "/" + row.id + account;
const route = (decision: "approve" | "reject") => queue + "/" + row.id + "/" + decision + account;
const notice = "Cette demande ne peut pas être approuvée pour le moment.";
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
  notifyManager.setNotifyFunction(callback => callback());
  vi.unstubAllGlobals();
});

function button(label: string) {
  return [...host.querySelectorAll("button")].find(item => item.textContent === label);
}

function checkbox() {
  return host.querySelector<HTMLInputElement>("input[type=checkbox]")!;
}

async function examine() {
  await act(async () => root.render(<QueryClientProvider client={cache}>
    <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <ClaimQueue userId={admin} onVerifySession={async () => false} />
    </MemoryRouter>
  </QueryClientProvider>));
  await vi.waitFor(() => expect(button("Examiner la demande")).toBeEnabled());
  await act(async () => button("Examiner la demande")!.click());
}

describe("administrator claim approval availability", () => {
  it.each(["masquage", "nouveau nom", "sortie de file"])(
    "exige une nouvelle confirmation après %s, sans renvoyer la décision", async change => {
      let rows = [{ ...row, approvalAvailable: true }];
      const request = vi.fn(async (url: string, options: RequestInit) => {
        if (url !== queue + account || options.method !== "GET") throw new Error("Lecture de la file attendue");
        return Response.json(rows);
      });
      vi.stubGlobal("fetch", request);
      const refresh = async () => {
        await act(async () => { await cache.refetchQueries({ queryKey: ["qmaps-admin", admin, "claims"] }); });
      };
      const approve = () => button("Confirmer l’attribution");
      await examine();
      await act(async () => checkbox().click());
      await refresh();
      expect(approve()).toBeEnabled();

      if (change === "masquage") {
        rows = [{ ...row, approvalAvailable: false }];
        await refresh();
        await vi.waitFor(() => expect(checkbox()).toBeDisabled());
        expect(checkbox()).not.toBeChecked();
      } else if (change === "sortie de file") {
        rows = [];
        await refresh();
        await vi.waitFor(() => expect(host).toHaveTextContent("Aucune demande en attente."));
      }
      rows = [{ ...row, placeName: change === "nouveau nom" ? "Café du Canal" : row.placeName, approvalAvailable: true }];
      await refresh();
      await vi.waitFor(() => expect(host).toHaveTextContent(rows[0].placeName));
      await vi.waitFor(() => expect(checkbox()).toBeEnabled());
      expect(checkbox()).not.toBeChecked();
      expect(approve()).toBeDisabled();
      await act(async () => approve()!.click());
      expect(request.mock.calls.every(([url, options]) => url === queue + account && options.method === "GET")).toBe(true);
      await act(async () => checkbox().click());
      expect(approve()).toBeEnabled();
    });

  it.each([false, null, "true"])("blocks only approval for a row whose current availability is %j", async approvalAvailable => {
    let remaining = true;
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (url === queue + account && options.method === "GET") return Response.json(remaining ? [{ ...row, approvalAvailable }] : []);
      if (url === route("reject") && options.method === "POST") {
        expect(JSON.parse(String(options.body))).toEqual({ confirmed: true });
        remaining = false;
        return Response.json({ status: "rejected" });
      }
      if (url === receipt && options.method === "GET" && !remaining) {
        return Response.json({ id: row.id, status: "rejected", decidedByViewer: true, attributionConfirmed: false });
      }
      throw new Error("Unexpected claim route");
    });
    vi.stubGlobal("fetch", request);
    await examine();
    expect(host).toHaveTextContent(notice);
    expect(button("Approuver")).toBeDisabled();
    expect(button("Confirmer l’attribution")).toBeDisabled();
    expect(checkbox()).toBeDisabled();
    await act(async () => button("Confirmer l’attribution")!.click());
    expect(request.mock.calls.map(([url]) => url)).toEqual([queue + account]);
    expect(button("Refuser")).toBeEnabled();
    await act(async () => button("Refuser")!.click());
    expect(button("Confirmer le refus")).toBeDisabled();
    await act(async () => checkbox().click());
    await act(async () => button("Confirmer le refus")!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Demande refusée."));
    expect(request.mock.calls.map(([url, options]) => [options.method, url])).toEqual([
      ["GET", queue + account], ["POST", route("reject")], ["GET", receipt], ["GET", queue + account],
    ]);
  });

  it("blocks a second approval when an explicit conflict leaves the row pending but unavailable", async () => {
    let available = true;
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (url === queue + account && options.method === "GET") return Response.json([{ ...row, approvalAvailable: available }]);
      if (url === route("approve") && options.method === "POST") {
        available = false;
        return Response.json({ error: "La demande n’est plus disponible" }, { status: 409 });
      }
      throw new Error("Unexpected claim route");
    });
    vi.stubGlobal("fetch", request);
    await examine();
    expect(button("Approuver")).toBeEnabled();
    expect(host).not.toHaveTextContent(notice);
    await act(async () => checkbox().click());
    expect(button("Confirmer l’attribution")).toBeEnabled();
    await act(async () => button("Confirmer l’attribution")!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent(notice));
    expect(button("Approuver")).toBeDisabled();
    expect(button("Refuser")).toBeEnabled();
    await act(async () => button("Confirmer l’attribution")!.click());
    expect(request.mock.calls.map(([url, options]) => [options.method, url])).toEqual([
      ["GET", queue + account], ["POST", route("approve")], ["GET", queue + account],
    ]);
  });

  it("holds an unconfirmed write through a missing receipt and only retries the read", async () => {
    let reads = 0;
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (url === queue + account && options.method === "GET") return Response.json(reads > 1 ? [] : [row]);
      if (url === route("approve") && options.method === "POST") return new Response(null, { status: 408 });
      if (url === receipt && options.method === "GET") {
        reads++;
        if (reads === 1) return Response.json({ error: "Demande introuvable" }, { status: 404 });
        return Response.json({ id: row.id, status: "approved", decidedByViewer: true, attributionConfirmed: true });
      }
      throw new Error("Unexpected claim route");
    });
    vi.stubGlobal("fetch", request);
    await examine();
    await act(async () => checkbox().click());
    await act(async () => button("Confirmer l’attribution")!.click());
    await vi.waitFor(() => expect(button("Relire la décision")).toBeEnabled());
    expect(button("Examiner la demande")).toBeDisabled();
    expect(button("Confirmer l’attribution")).toBeUndefined();
    expect(host).toHaveTextContent("Le résultat reste à vérifier pour Fiche de recette.");
    expect(host).not.toHaveTextContent("Demande approuvée.");
    await act(async () => button("Relire la décision")!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Demande approuvée. La fiche a été attribuée."));
    expect(button("Relire la décision")).toBeUndefined();
    expect(request.mock.calls.map(([url, options]) => [options.method, url])).toEqual([
      ["GET", queue + account], ["POST", route("approve")], ["GET", receipt], ["GET", queue + account],
      ["GET", receipt], ["GET", queue + account],
    ]);
  });
});
