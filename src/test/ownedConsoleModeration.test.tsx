import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { focusManager, notifyManager, onlineManager, QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnedWorkspace from "@/pages/OwnedWorkspace";

const api = "/api/v1/browser/";
const webRelease = "/qmaps-release.json", apiRelease = "/api/v1/release";
const webSha = "a".repeat(40), apiSha = "b".repeat(40);
const owner = { id: "qa-owner", handle: "qa-owner", roles: ["admin"] };
const otherAdmin = { id: "qa-other-admin", handle: "qa-other-admin", roles: ["admin"] };
const overviewPath = (id = owner.id) => "console?" + new URLSearchParams({ account: id });
const overviewUrl = api + overviewPath();
const listingQueue = "console/listing-reports?account=" + owner.id;
const photoQueue = "console/photo-reports?account=" + owner.id;
const closureQueue = "console/closures?account=" + owner.id;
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
  vi.useRealTimers();
});

async function openConsole(roles: string[], consoleStatus = 200, photos: (typeof photo)[] = [], fixture?: {
  read?: (url: string, options?: RequestInit) => Response | Promise<Response> | undefined;
  write?: (url: string, options?: RequestInit) => Response | Promise<Response>;
  sibling?: React.ReactNode;
}) {
  const request = vi.fn(async (url: string, options?: RequestInit) => {
    if (options?.method === "POST" && fixture?.write) return fixture.write(url, options);
    expect(options?.method ?? "GET").toBe("GET");
    const response = fixture?.read?.(url, options);
    if (response) return response;
    if (url === api + "me") return Response.json({ ...owner, roles });
    if (url === webRelease) return Response.json({ sha: webSha });
    if (url === apiRelease) return Response.json({ service: "QMAPS", component: "api", sha: apiSha });
    if (url === overviewUrl) return consoleStatus === 200
      ? Response.json({ places: 1, accounts: 1, media: 0, database: "PostgreSQL" })
      : Response.json({ error: consoleStatus === 401 ? "Connexion requise" : "Accès propriétaire requis" }, { status: consoleStatus });
    if (url === api + listingQueue) return Response.json([
      { id: "qa-report", target_type: "business", target_id: "qa-place", details: "Signalement de recette", created_at: "2026-11-27" },
    ]);
    if (url === api + photoQueue) return Response.json(photos);
    if (url === api + closureQueue) return Response.json([]);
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
    expect(reads()).toEqual(expect.arrayContaining([api + listingQueue, api + photoQueue]));
    expect(section?.querySelector('nav[aria-label="Pages des photos signalées"]')).toBeNull();
    expect(reads()).not.toContain(api + "console/photo-reports/page?account=" + owner.id);
    await vi.waitFor(() => expect(reads()).toContain(api + "console/claims?account=" + owner.id));
    expect(host).not.toHaveTextContent("Demandes de gestion des fiches");
    expect(reads().some(path => path.includes("console/owner-transfers"))).toBe(false);
    expect(host).not.toHaveTextContent("Transferts de gestion des fiches");
  });

  it("does not request the console or report queues for a non-admin account", async () => {
    const reads = await openConsole(["user"]);
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Accès propriétaire requis"));
    expect(host.querySelector("#moderation")).toBeNull();
    expect(reads()).toEqual([api + "me"]);
  });

  const retryAccess = () => [...host.querySelectorAll("button")]
    .find(button => button.textContent === "Réessayer de vérifier les accès");
  const verifySession = () => [...host.querySelectorAll("button")]
    .find(button => button.textContent === "Vérifier ma connexion");
  const counts = { places: 1, accounts: 1, media: 0, database: "PostgreSQL" };
  const listing = { id: "e351bb72-6cbd-4de5-8c01-65afb1b6ff99", target_type: "business", target_id: "1944a6d1-a00d-49b9-84b0-c480074e3f26", details: "Signalement de la fiche exacte", created_at: "2026-11-30" };
  const reportQueues = [
    { kind: "photo", heading: "Photos signalées", queue: photoQueue, row: photo,
      open: "Retirer la photo", confirm: "Confirmer le retrait", operation: "remove", code: 401, message: "Connexion requise" },
    { kind: "listing", heading: "Signalements des fiches et des éditeurs", queue: listingQueue, row: listing,
      open: "Masquer la fiche", confirm: "Confirmer", operation: "hide", code: 409, message: "Session modifiée" },
  ];
  const byLabel = (label: string, container: ParentNode | null | undefined = host) =>
    [...(container?.querySelectorAll("button") ?? [])].find(button => button.textContent === label);
  const panelFor = (heading: string) => [...host.querySelectorAll("h3")]
    .find(title => title.textContent === heading)?.closest("section");
  async function clickButton(getButton: () => HTMLButtonElement | undefined, label?: string) {
    await vi.waitFor(() => expect(getButton(), label).toBeEnabled());
    await act(async () => getButton()!.click());
  }

  const claimQueue = api + "console/claims?account=" + owner.id;
  const claimSection = () => host.querySelector('section[aria-labelledby="qmaps-claims-title"]');

  it("permet de relire les accès de la console après un aperçu suspendu", async () => {
    vi.useFakeTimers();
    let overviewReads = 0;
    let stalledSignal: AbortSignal | null | undefined;
    const reads = await openConsole(owner.roles, 200, [], {
      read: (url, options) => {
        if (url === overviewUrl) {
          if (++overviewReads === 1) {
            stalledSignal = options?.signal;
            return new Promise<Response>(() => {});
          }
          return Response.json(counts);
        }
        if (url === claimQueue) return Response.json([]);
      },
    });
    await vi.waitFor(() => expect(host).toHaveTextContent("Vérification des accès…"));
    expect(reads()).toEqual([api + "me", overviewUrl]);
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(stalledSignal?.aborted).toBe(true);
    expect(reads()).toEqual([api + "me", overviewUrl]);
    await clickButton(retryAccess);
    await vi.waitFor(() => expect(claimSection()).toHaveTextContent("Aucune demande en attente."));
    expect(reads().filter(url => url === overviewUrl || url === claimQueue))
      .toEqual([overviewUrl, overviewUrl, claimQueue]);
  });

  it("rend la vérification admin à nouveau disponible sans relire la file après un GET de session suspendu", async () => {
    vi.useFakeTimers();
    let identityReads = 0;
    let claimReads = 0;
    let stalledSignal: AbortSignal | null | undefined;
    let finishStalledRead!: (response: Response) => void;
    const stalledRead = new Promise<Response>(resolve => { finishStalledRead = resolve; });
    const reads = await openConsole(owner.roles, 200, [], {
      read: (url, options) => {
        if (url === api + "me" && ++identityReads === 2) {
          stalledSignal = options?.signal;
          return stalledRead;
        }
        if (url === claimQueue) return ++claimReads === 1
          ? Response.json({ error: "Session modifiée" }, { status: 409 })
          : Response.json([]);
      },
    });
    const verifyClaims = () => byLabel("Vérifier ma connexion", claimSection());
    await act(async () => vi.advanceTimersByTimeAsync(10));
    expect(verifyClaims()).toBeEnabled();
    await act(async () => verifyClaims()!.click());
    expect(verifyClaims()).toBeDisabled();
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(stalledSignal?.aborted).toBe(true);
    expect(claimSection()).toHaveTextContent("Impossible de vérifier votre connexion.");
    expect(claimReads).toBe(1);
    await act(async () => finishStalledRead(Response.json(otherAdmin)));
    expect(verifyClaims()).toBeEnabled();
    expect(reads()).not.toContain(api + overviewPath(otherAdmin.id));
    await act(async () => verifyClaims()!.click());
    await act(async () => vi.advanceTimersByTimeAsync(10));
    expect(claimSection()).toHaveTextContent("Aucune demande en attente.");
    expect(reads().filter(url => url === api + "me" || url === claimQueue))
      .toEqual([api + "me", claimQueue, api + "me", api + "me", claimQueue]);
  });

  const reportPanel = () => panelFor("Signalements des fiches et des éditeurs");
  const reportButton = (label: string) => () => byLabel(label, reportPanel() ?? null);
  const listingScope = "?account=" + owner.id;
  const reportItem = api + "console/listing-reports/" + listing.id;
  const reportReceipt = reportItem + "/receipt" + listingScope;
  const reportDismissal = reportItem + "/dismiss" + listingScope;
  const reportFlag = { ...counts, listing_report_receipt_available: true };

  it.each(["after lost reads", "during the POST"] as const)(
    "keeps my exact listing decision across Mon compte navigation %s", async scenario => {
      const writes: string[] = [];
      let receiptReads = 0;
      let postSignal: AbortSignal | null | undefined;
      let completePost!: (response: Response) => void;
      const pendingPost = new Promise<Response>(resolve => { completePost = resolve; });
      const requests = await openConsole(owner.roles, 200, [], {
        read: url => {
          if (url === overviewUrl) return Response.json(reportFlag);
          if (url === api + listingQueue) return Response.json(writes.length ? [] : [listing]);
          if (url === reportReceipt) {
            if (++receiptReads === 1 && scenario === "after lost reads")
              return Response.json({ error: "Lecture indisponible" }, { status: 503 });
            return Response.json({ account: owner.id, reportId: listing.id, decision: "dismiss", reviewedAt: "2026-11-30T17:00:00Z" });
          }
        },
        write: (url, options) => {
          writes.push(url);
          postSignal = options?.signal;
          return scenario === "during the POST" ? pendingPost : Response.json({ error: "Réponse perdue" }, { status: 408 });
        },
      });
      await clickButton(reportButton("Classer sans action"));
      expect(writes).toEqual([reportDismissal]);
      if (scenario === "after lost reads") await vi.waitFor(() =>
        expect(reportButton("Relire le reçu du signalement")()).toBeEnabled());
      await act(async () => host.querySelector<HTMLAnchorElement>('nav a[href="/compte"]')!.click());
      if (scenario === "during the POST") {
        expect(postSignal?.aborted).toBe(true);
        await act(async () => completePost(new Response(null, { status: 204 })));
      }
      await act(async () => host.querySelector<HTMLAnchorElement>('nav a[href="/console"]')!.click());
      await clickButton(reportButton("Relire le reçu du signalement"));
      await vi.waitFor(() => expect(reportPanel()).toHaveTextContent("Classement confirmé par le reçu."));
      expect(requests().filter(url => url.includes("/receipt"))).toEqual(
        scenario === "during the POST" ? [reportReceipt] : [reportReceipt, reportReceipt]);
      expect(writes).toEqual([reportDismissal]);
    },
  );

  it("discards the listing decision when session verification finds another administrator", async () => {
    const writes: string[] = [];
    let identityReads = 0;
    const requests = await openConsole(owner.roles, 200, [], {
      read: url => {
        if (url === api + "me") return Response.json(++identityReads === 1 ? owner : otherAdmin);
        if (url === overviewUrl || url === api + overviewPath(otherAdmin.id)) return Response.json(reportFlag);
        if (url === api + listingQueue) return Response.json([listing]);
        if (url === reportReceipt) return Response.json({ error: "Session modifiée" }, { status: 409 });
        if (url.startsWith(api + "console/") && url.endsWith("?account=" + otherAdmin.id)) return Response.json([]);
      },
      write: url => { writes.push(url); return new Response(null, { status: 204 }); },
    });
    await clickButton(reportButton("Classer sans action"));
    await clickButton(reportButton("Vérifier ma connexion"));
    await vi.waitFor(() => expect(reportPanel()).toHaveTextContent("Aucun signalement ouvert."));
    expect(reportButton("Relire le reçu du signalement")()).toBeUndefined();
    expect(reportButton("Revenir à la file sans confirmer")()).toBeUndefined();
    expect(requests().filter(url => url.includes("/receipt"))).toEqual([reportReceipt]);
    expect(writes).toEqual([reportDismissal]);
  });

  it("opens the 51st reported photo without dismissing any report", async () => {
    const first = Array.from({ length: 50 }, (_, index) => ({ ...photo,
      id: `b962bb74-d5d0-4d10-bfe3-${String(index + 1).padStart(12, "0")}`, name: `Photo de recette ${index + 1}` }));
    const next = { ...photo, id: "b962bb74-d5d0-4d10-bfe3-000000000051", name: "Photo de recette 51" };
    const page = api + "console/photo-reports/page?account=" + owner.id;
    const secondPage = page + "&after=recette_50";
    let secondRead = 0;
    const read = await openConsole(owner.roles, 200, first, {
      read: url => {
        if (url === overviewUrl) return Response.json({ ...counts, photo_report_paging_available: true });
        if (url === page) return Response.json({ items: first, nextCursor: "recette_50" });
        if (url === secondPage) return ++secondRead === 1
          ? Response.json({ error: "Service indisponible" }, { status: 503 })
          : Response.json({ items: [next], nextCursor: null });
      },
    });
    const panel = () => panelFor("Photos signalées");
    const button = (label: string) => () => byLabel(label, panel());
    await vi.waitFor(() => expect(panel()).toHaveTextContent("Photo de recette 50"));
    expect(panel()).not.toHaveTextContent(next.name);
    await clickButton(button("Page suivante"), "la 51e photo doit rester accessible");
    await vi.waitFor(() => expect(panel()).toHaveTextContent("Service indisponible"));
    expect(button("Page précédente")()).toBeEnabled();
    await clickButton(button("Réessayer de charger les photos signalées"));
    await vi.waitFor(() => expect(panel()?.querySelector("img")).toHaveAccessibleName("Photo signalée de " + next.name));
    expect(panel()).not.toHaveTextContent("Photo de recette 50");
    expect(button("Page suivante")()).toBeDisabled();
    await clickButton(button("Page précédente"));
    await vi.waitFor(() => expect(panel()).toHaveTextContent("Photo de recette 50"));
    expect(read().filter(url => url.includes("/console/photo-reports"))).toEqual([page, secondPage, secondPage, page]);
  });

  const transferPath = api + "console/owner-transfers";
  const transferAccount = "?account=" + owner.id;
  const transfer = { id: "d962bb74-d5d0-4d10-bfe3-cc48d86c7782", placeId: "e962bb74-d5d0-4d10-bfe3-cc48d86c7782",
    currentOwnerId: "a962bb74-d5d0-4d10-bfe3-cc48d86c7782", requestedOwnerId: "c962bb74-d5d0-4d10-bfe3-cc48d86c7782",
    placeName: "Commerce à transmettre", reason: "Vérification préalable", createdAt: "2026-11-28T14:00:00Z", approvalAvailable: true };
  const queueTransfer = transferPath + transferAccount;
  const exactTransfer = transferPath + "/" + transfer.id + transferAccount;
  const transferPanel = () => panelFor("Transferts de gestion des fiches");
  const transferButton = (label: string) => () => byLabel(label, transferPanel() ?? null);
  const transferFlag = { ...counts, owner_transfers_available: true };
  const transferConflict = "Le transfert ne peut pas être enregistré dans cet état.";
  const creationScenarios = ["direct", "lost", "wrong receipt", "legacy after capability", "ambiguous conflict", "confirmed conflict"];

  async function createTransfer() {
    const parties = { placeId: transfer.placeId, currentOwnerId: transfer.currentOwnerId, requestedOwnerId: transfer.requestedOwnerId };
    await clickButton(transferButton("Préparer un transfert"));
    await act(async () => {
      for (const [key, value] of Object.entries(parties)) {
        const control = transferPanel()!.querySelector<HTMLInputElement>(`input[name="${key}"]`)!;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(control, value);
        control.dispatchEvent(new Event("input", { bubbles: true }));
      }
    });
    await clickButton(transferButton("Examiner la nouvelle demande"));
    expect(transferPanel()).toHaveTextContent(transfer.currentOwnerId);
    expect(transferPanel()).toHaveTextContent(transfer.requestedOwnerId);
    expect(transferButton("Créer la demande en attente")()).toBeDisabled();
    await act(async () => transferPanel()!.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    await clickButton(transferButton("Créer la demande en attente"));
  }

  it.each(["approve", "reject", "other"])("retires the creation notice only for its own decided transfer (%s)", async mode => {
    const target = mode === "other" ? { ...transfer, id: "b962bb74-d5d0-4d10-bfe3-cc48d86c7782" } : transfer;
    const approve = mode !== "reject";
    const decisionUrl = transferPath + "/" + target.id + (approve ? "/approve" : "/reject") + transferAccount;
    const writes: string[] = [];
    await openConsole(owner.roles, 200, [], {
      read: url => {
        if (url === overviewUrl) return Response.json({ ...transferFlag, owner_transfer_create_available: true });
        if (url === queueTransfer) return Response.json(writes.length === 1 ? [target] : []);
      },
      write: (url, options) => {
        writes.push(url);
        if (url === queueTransfer) return Response.json({
          ...JSON.parse(String(options?.body)), id: transfer.id.toUpperCase(), createdAt: transfer.createdAt,
        }, { status: 201 });
        return Response.json({ ...target, status: approve ? "approved" : "rejected", decidedByViewer: true,
          decidedAt: "2026-11-28T15:00:00Z", note: null, attributionConfirmed: approve });
      },
    });
    await createTransfer();
    const notice = "L’attribution n’a pas été modifiée par cette demande.";
    await vi.waitFor(() => expect(transferPanel()).toHaveTextContent(notice));
    await clickButton(transferButton("Examiner le transfert"));
    await clickButton(transferButton(approve ? "Approuver le transfert" : "Refuser le transfert"));
    expect(transferPanel()).toHaveTextContent(notice);
    await act(async () => transferPanel()!.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    await clickButton(transferButton(approve ? "Confirmer le transfert" : "Confirmer le refus du transfert"));
    await vi.waitFor(() => expect(transferPanel()).toHaveTextContent(approve
      ? "Transfert approuvé et attribution confirmée." : "Refus du transfert confirmé."));
    if (mode === "other") expect(transferPanel()).toHaveTextContent(notice);
    else expect(transferPanel()).not.toHaveTextContent(notice);
    expect(writes).toEqual([queueTransfer, decisionUrl]);
  });

  it.each(creationScenarios)("creates only a scoped pending transfer (%s)", async mode => {
    let created = false, receiptId = "";
    const writes: string[] = [];
    const parties = { placeId: transfer.placeId, currentOwnerId: transfer.currentOwnerId, requestedOwnerId: transfer.requestedOwnerId };
    const receipt = () => ({ ...parties, id: transfer.id, requestId: receiptId, createdAt: transfer.createdAt, reason: null });
    const reads = await openConsole(owner.roles, 200, [], {
      read: url => {
        if (url === overviewUrl) return Response.json({ ...transferFlag, owner_transfer_create_available: true });
        if (url === queueTransfer) return Response.json(created ? [transfer] : []);
        if (url === `${transferPath}/requests/${receiptId}${transferAccount}`) return Response.json(
          mode === "wrong receipt" ? { ...receipt(), placeId: transfer.requestedOwnerId } : receipt());
      },
      write: (url, options) => {
        writes.push(url);
        expect(url).toBe(queueTransfer);
        const body = JSON.parse(String(options?.body));
        receiptId = body.requestId;
        expect(body).toEqual({ requestId: expect.stringMatching(/^[0-9a-f-]{36}$/), ...parties, reason: null, confirmed: true });
        created = mode !== "legacy after capability" && mode !== "confirmed conflict";
        if (mode === "legacy after capability") return Response.json({ error: "Introuvable" }, { status: 404 });
        if (mode === "confirmed conflict") return Response.json({ error: transferConflict }, { status: 409 });
        if (mode === "ambiguous conflict") return Response.json({ error: "Conflit en amont" }, { status: 409 });
        return mode === "direct" ? Response.json(receipt(), { status: 201 }) : Response.json({ error: "Réponse perdue" }, { status: 408 });
      },
    });
    await createTransfer();
    if (mode === "wrong receipt") {
      await vi.waitFor(() => expect(transferButton("Relire le reçu de création")()).toBeEnabled());
      expect(transferPanel()).not.toHaveTextContent("La demande de transfert a été créée.");
    } else if (mode === "legacy after capability") {
      await vi.waitFor(() => expect(transferPanel()).toHaveTextContent("La création de transferts n’est pas disponible sur ce serveur."));
      expect(transferPanel()).not.toHaveTextContent("La demande de transfert a été créée.");
    } else if (mode === "confirmed conflict") {
      await vi.waitFor(() => expect(transferPanel()).toHaveTextContent(transferConflict));
      expect(transferButton("Relire le reçu de création")()).toBeUndefined();
      expect(transferPanel()).not.toHaveTextContent(transfer.placeName);
    } else {
      await vi.waitFor(() => expect(transferPanel()).toHaveTextContent("La demande de transfert a été créée."));
      expect(transferPanel()).toHaveTextContent("L’attribution n’a pas été modifiée par cette demande.");
      await vi.waitFor(() => expect(transferPanel()).toHaveTextContent(transfer.placeName));
    }
    const refreshed = ["direct", "lost", "ambiguous conflict"].includes(mode);
    const checkedReceipt = ["lost", "wrong receipt", "ambiguous conflict"].includes(mode);
    expect(reads().filter(url => url === queueTransfer)).toHaveLength(refreshed ? 3 : 2);
    expect(reads().filter(url => url.includes("/requests/"))).toEqual(
      checkedReceipt ? [`${transferPath}/requests/${receiptId}${transferAccount}`] : []);
    expect(writes).toEqual([queueTransfer]);
    expect(reads().some(url => /\/(approve|reject)\?/.test(url))).toBe(false);
  });

  it("keeps transfer review available without the new creation capability", async () => {
    const read = await openConsole(owner.roles, 200, [], { read: url => url === overviewUrl ? Response.json(transferFlag) :
      url === queueTransfer ? Response.json([transfer]) : undefined });
    await vi.waitFor(() => expect(transferButton("Examiner le transfert")()).toBeEnabled());
    expect(transferButton("Préparer un transfert")()).toBeUndefined();
    expect(read().some(url => url.includes("/requests/"))).toBe(false);
  });

  it.each(["direct", "lost", "different target"])("checks an exact transfer receipt without replay (%s)", async mode => {
    let settled = false;
    const receipt = { id: transfer.id, placeId: transfer.placeId, currentOwnerId: transfer.currentOwnerId,
      requestedOwnerId: transfer.requestedOwnerId, status: "approved", decidedByViewer: true,
      decidedAt: "2026-11-28T15:00:00Z", note: null, attributionConfirmed: true };
    const reads = await openConsole(owner.roles, 200, [], {
      read: url => {
        if (url === overviewUrl) return Response.json(transferFlag);
        if (url === queueTransfer) return Response.json(settled ? [] : [transfer]);
        if (url === exactTransfer) return Response.json(mode === "different target" ? { ...receipt, placeId: receipt.requestedOwnerId } : receipt);
      },
      write: (url, options) => {
        expect(url).toBe(transferPath + "/" + transfer.id + "/approve" + transferAccount);
        expect(JSON.parse(String(options?.body))).toEqual({ confirmed: true, note: null, expected: {
          placeId: transfer.placeId, currentOwnerId: transfer.currentOwnerId, requestedOwnerId: transfer.requestedOwnerId,
        } });
        settled = true;
        return mode === "direct" ? Response.json(receipt) : Response.json({ error: "Réponse perdue" }, { status: 408 });
      },
    });
    await vi.waitFor(() => expect(transferPanel()).toHaveTextContent(transfer.placeName));
    expect(transferPanel()).not.toHaveTextContent(transfer.requestedOwnerId);
    await clickButton(transferButton("Examiner le transfert"));
    expect(transferPanel()).toHaveTextContent(transfer.requestedOwnerId);
    await clickButton(transferButton("Approuver le transfert"));
    expect(transferButton("Confirmer le transfert")()).toBeDisabled();
    const consent = transferPanel()!.querySelector<HTMLInputElement>('input[type="checkbox"]');
    await act(async () => consent!.click());
    await clickButton(transferButton("Confirmer le transfert"));
    if (mode === "different target") {
      await vi.waitFor(() => expect(transferButton("Relire le reçu du transfert")()).toBeEnabled());
      expect(transferPanel()).not.toHaveTextContent("Transfert approuvé et attribution confirmée.");
    } else await vi.waitFor(() => expect(transferPanel()).toHaveTextContent("Transfert approuvé et attribution confirmée."));
    expect(settled).toBe(true);
    expect(reads().filter(url => url === exactTransfer)).toHaveLength(mode === "direct" ? 0 : 1);
    expect(reads().filter(url => url.includes("/approve?"))).toHaveLength(1);
  });

  it("does not arm approvals on a request whose old ownership is no longer valid", async () => {
    await openConsole(owner.roles, 200, [], { read: url => url === overviewUrl ? Response.json(transferFlag) :
      url === queueTransfer ? Response.json([{ ...transfer, approvalAvailable: false }]) : undefined });
    await clickButton(transferButton("Examiner le transfert"));
    expect(transferButton("Approuver le transfert")()).toBeDisabled();
    expect(transferPanel()).toHaveTextContent("Le transfert ne peut pas être approuvé dans l’état actuel.");
  });

  it("hides refused transfer parties and needs the same admin plus a fresh queue before reopening", async () => {
    let identityReads = 0, writes = 0;
    let resolveQueue!: (response: Response) => void;
    const delayedQueue = new Promise<Response>(resolve => { resolveQueue = resolve; });
    const reads = await openConsole(owner.roles, 200, [], {
      read: url => {
        if (url === api + "me") { identityReads++; return Response.json(owner); }
        if (url === overviewUrl) return Response.json(transferFlag);
        if (url === queueTransfer) return identityReads > 1 ? delayedQueue : Response.json([transfer]);
      },
      write: () => { writes++; return Response.json({ error: "Session modifiée" }, { status: 409 }); },
    });
    await clickButton(transferButton("Examiner le transfert"));
    await clickButton(transferButton("Refuser le transfert"));
    await act(async () => transferPanel()!.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    await clickButton(transferButton("Confirmer le refus du transfert"));
    await vi.waitFor(() => expect(transferPanel()).toHaveTextContent("Session modifiée"));
    expect(transferPanel()).not.toHaveTextContent(transfer.requestedOwnerId);
    expect(transferPanel()).not.toHaveTextContent(transfer.placeName);
    await clickButton(transferButton("Vérifier ma connexion"));
    await vi.waitFor(() => expect(reads().filter(url => url === queueTransfer)).toHaveLength(2));
    expect(transferPanel()).not.toHaveTextContent(transfer.placeName);
    await act(async () => resolveQueue(Response.json([transfer])));
    await clickButton(transferButton("Examiner le transfert"));
    expect(transferPanel()).toHaveTextContent(transfer.placeName);
    expect(transferButton("Confirmer le refus du transfert")()).toBeUndefined();
    expect(writes).toBe(1);
    expect(reads()).not.toContain(exactTransfer);
  });

  it.each(reportQueues)("recovers the exact $kind queue after a decision refusal without replaying it", async fixture => {
    const queue = api + fixture.queue;
    const [route, account] = queue.split("?");
    const action = `${route}/${fixture.row.id}/${fixture.operation}?${account}`;
    const panel = (label: string) => () => byLabel(label, panelFor(fixture.heading) ?? null);
    const thumbnail = () => panelFor(fixture.heading)?.querySelector("img");
    const details = fixture.kind === "photo" ? photo.name : listing.details;
    const writes: string[] = [];
    let identityReads = 0;
    let settleQueue!: (answer: Response) => void;
    const freshQueue = new Promise<Response>(resolve => { settleQueue = resolve; });
    const reads = await openConsole(owner.roles, 200, [photo], {
      read: (url, options) => {
        if (url === api + "me") {
          identityReads++;
          return Response.json(owner);
        }
        if (url !== queue) return undefined;
        expect(options).toMatchObject({ credentials: "same-origin", cache: "no-store", signal: expect.any(AbortSignal) });
        return identityReads === 1 ? Response.json([fixture.row]) : freshQueue;
      },
      write: url => {
        expect(url).toBe(action);
        writes.push(url);
        return Response.json({ error: fixture.message }, { status: fixture.code });
      },
    });

    await clickButton(panel(fixture.open));
    expect(panelFor(fixture.heading)).toHaveTextContent(details);
    if (fixture.kind === "photo") {
      const preview = `${route}/${fixture.row.id}/preview?${account}`;
      await act(async () => thumbnail()!.dispatchEvent(new Event("error")));
      expect(thumbnail()).toHaveAttribute("src", preview);
    }
    await clickButton(panel(fixture.confirm));
    await vi.waitFor(() => expect(panelFor(fixture.heading)).toHaveTextContent(fixture.message));
    expect(writes).toEqual([action]);
    expect(reads().filter(url => url === queue)).toHaveLength(1);
    expect(host).toHaveTextContent("État de la plateforme");
    expect(panelFor(fixture.heading)).not.toHaveTextContent(details);
    expect(thumbnail()).toBeNull();

    await clickButton(() => byLabel("Actualiser"));
    await vi.waitFor(() => expect(byLabel("Actualiser")).toBeEnabled());
    expect(reads().filter(url => url === api + "me" || url === queue)).toEqual([api + "me", queue]);
    expect(panelFor(fixture.heading)).not.toHaveTextContent(details);
    expect(panel("Vérifier ma connexion")()).toHaveAccessibleName("Vérifier ma connexion pour les " + fixture.heading.toLowerCase());
    await clickButton(panel("Vérifier ma connexion"), "Vérification de la session proposée par cette file");
    expect(panelFor(fixture.heading)).not.toHaveTextContent(details);
    expect(thumbnail()).toBeNull();
    await vi.waitFor(() => expect(reads().filter(url => url === queue)).toHaveLength(2));
    expect(reads().filter(url => url === api + "me" || url === queue)).toEqual([api + "me", queue, api + "me", queue]);
    expect(panel(fixture.open)()?.disabled ?? true).toBe(true);
    expect(panel(fixture.confirm)()).toBeUndefined();
    await act(async () => settleQueue(Response.json([fixture.row])));

    await vi.waitFor(() => expect(panel(fixture.open)()).toBeEnabled());
    expect(panelFor(fixture.heading)).toHaveTextContent(details);
    if (fixture.kind === "photo") expect(thumbnail()).toHaveAttribute("src", "/api/v1/photos/" + fixture.row.id);
    expect(panel(fixture.confirm)()).toBeUndefined();
    expect(writes).toEqual([action]);
    await clickButton(panel(fixture.open));
    expect(panel(fixture.confirm)()).toBeEnabled();
    expect(writes).toEqual([action]);
  });

  it.each(reportQueues)("requires session verification after a later $kind queue refusal", async fixture => {
    const queue = api + fixture.queue;
    const panel = (label: string) => () => byLabel(label, panelFor(fixture.heading) ?? null);
    const failure = fixture.kind === "listing" ? { status: 403, message: "Accès propriétaire requis" }
      : { status: fixture.code, message: fixture.message };
    let queueReads = 0;
    let identityReads = 0;
    const reads = await openConsole(owner.roles, 200, [photo], { read: url => {
      if (url === api + "me") {
        identityReads++;
        return Response.json(owner);
      }
      if (url !== queue) return undefined;
      if (++queueReads === 2) return Response.json({ error: failure.message }, { status: failure.status });
      if (queueReads === 3 && identityReads > 1) return fixture.kind === "photo"
        ? Response.json({ error: "Lecture indisponible" }, { status: 503 }) : Response.json([null]);
      return Response.json([fixture.row]);
    } });

    await clickButton(panel(fixture.open));
    expect(panel(fixture.confirm)()).toBeEnabled();
    await clickButton(() => byLabel("Actualiser"));
    await vi.waitFor(() => expect(panelFor(fixture.heading)).toHaveTextContent(failure.message));
    expect(host).toHaveTextContent("État de la plateforme");
    expect(identityReads).toBe(1);

    await clickButton(panel("Vérifier ma connexion"), "Vérification de la session proposée par cette file");
    await vi.waitFor(() => expect(panelFor(fixture.heading)).toHaveTextContent("Impossible de vérifier la file de modération."));
    expect(panelFor(fixture.heading)).not.toHaveTextContent(fixture.kind === "photo" ? photo.name : listing.details);
    expect(panelFor(fixture.heading)?.querySelector("img")).toBeNull();
    expect(panel(fixture.open)()?.disabled ?? true).toBe(true);
    expect(panel(fixture.confirm)()).toBeUndefined();
    await clickButton(panel("Vérifier ma connexion"));
    await vi.waitFor(() => expect(panel(fixture.open)()).toBeEnabled());
    expect(panel(fixture.confirm)()).toBeUndefined();
    expect(reads().filter(url => url === api + "me" || url === queue)).toEqual([
      api + "me", queue, queue, api + "me", queue, api + "me", queue,
    ]);
  });

  it.each([null, otherAdmin])("does not reread the old photo queue when recovery reports account %j", async account => {
    const queue = api + photoQueue;
    let identityReads = 0;
    let queueReads = 0;
    const reads = await openConsole(owner.roles, 200, [photo], { read: url => {
      if (url === api + "me") return ++identityReads === 1 ? Response.json(owner) : account
        ? Response.json(account) : Response.json({ error: "Connexion requise" }, { status: 401 });
      if (url === queue && ++queueReads > 1) return Response.json({ error: "Session modifiée" }, { status: 409 });
      if (url === api + overviewPath(otherAdmin.id)) return Response.json(counts);
      if (url.startsWith(api + "console/") && url.endsWith("?account=" + otherAdmin.id)) return Response.json([]);
      return undefined;
    } });

    await vi.waitFor(() => expect(byLabel("Retirer la photo")).toBeEnabled());
    await clickButton(() => byLabel("Actualiser"));
    await vi.waitFor(() => expect(panelFor("Photos signalées")).toHaveTextContent("Session modifiée"));
    await clickButton(() => byLabel("Vérifier ma connexion", panelFor("Photos signalées")));

    await vi.waitFor(() => expect(host).toHaveTextContent(account ? "Aucun signalement en attente." : "Identifiant"));
    expect(byLabel("Retirer la photo")).toBeUndefined();
    expect(reads().filter(url => url === api + "me" || url === queue)).toEqual([api + "me", queue, queue, api + "me"]);
  });

  const closure = { id: "167103e1-3608-4c18-af83-e1bdfe15232d", user_id: "qa-private-closure-account",
    status: "processing", requested_at: "2026-11-30T12:00:00Z" };
  const closurePanel = () => panelFor("Demandes de fermeture");
  const closureRecovery = () => byLabel("Vérifier ma connexion", closurePanel());
  const closureConfirmation = () => closurePanel()?.querySelector<HTMLInputElement>("input");
  const finishClosure = () => byLabel("Fermer définitivement le compte", closurePanel());

  it("hides the refused closure decision and requires the same admin and a fresh queue before rearming it", async () => {
    const queue = api + closureQueue;
    const [route, account] = queue.split("?");
    const action = `${route}/${closure.id}/finish?${account}`;
    const writes: string[] = [];
    let identityReads = 0;
    let resolveQueue!: (answer: Response) => void;
    const freshQueue = new Promise<Response>(resolve => { resolveQueue = resolve; });
    const reads = await openConsole(owner.roles, 200, [], {
      read: (url, options) => {
        if (url === api + "me") {
          identityReads++;
          return Response.json(owner);
        }
        if (url !== queue) return undefined;
        expect(options).toMatchObject({ credentials: "same-origin", cache: "no-store", signal: expect.any(AbortSignal) });
        return identityReads === 1 ? Response.json([closure]) : freshQueue;
      },
      write: url => {
        expect(url).toBe(action);
        writes.push(url);
        return Response.json({ error: "Session modifiée" }, { status: 409 });
      },
    });
    await vi.waitFor(() => expect(closureConfirmation()).toBeInTheDocument());
    const originalInput = closureConfirmation()!;
    await act(async () => {
      originalInput.closest("details")!.open = true;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(originalInput, closure.id);
      originalInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await clickButton(finishClosure);
    await vi.waitFor(() => expect(closurePanel()).toHaveTextContent("Session modifiée"));
    expect(closurePanel()).not.toHaveTextContent(closure.user_id);
    expect(closureConfirmation()).toBeNull();
    expect(reads().filter(url => url === api + "me" || url === queue)).toEqual([api + "me", queue]);

    await clickButton(() => byLabel("Actualiser"));
    await vi.waitFor(() => expect(byLabel("Actualiser")).toBeEnabled());
    expect(reads().filter(url => url === api + "me" || url === queue)).toEqual([api + "me", queue]);
    await clickButton(closureRecovery);
    await vi.waitFor(() => expect(reads().filter(url => url === api + "me" || url === queue))
      .toEqual([api + "me", queue, api + "me", queue]));
    expect(closureRecovery()).toBeDisabled();
    expect(closurePanel()).not.toHaveTextContent(closure.user_id);
    expect(finishClosure()).toBeUndefined();
    await act(async () => resolveQueue(Response.json([closure])));
    await vi.waitFor(() => expect(closureConfirmation()).toHaveValue(""));
    expect(closureConfirmation()).not.toBe(originalInput);
    expect(finishClosure()).toBeDisabled();
    expect(closurePanel()).not.toHaveTextContent("Fermeture confirmée");
    expect(writes).toEqual([action]);
  });

  it("keeps a late closure read refusal closed if the first verified reload fails", async () => {
    const queue = api + closureQueue;
    let identityReads = 0;
    let queueReads = 0;
    const reads = await openConsole(owner.roles, 200, [], { read: url => {
      if (url === api + "me") { identityReads++; return Response.json(owner); }
      if (url !== queue) return undefined;
      if (++queueReads === 2) return Response.json({ error: "Accès propriétaire requis" }, { status: 403 });
      if (queueReads === 3) return Response.json([null]);
      return Response.json([closure]);
    } });
    await vi.waitFor(() => expect(closurePanel()).toHaveTextContent(closure.user_id));
    await clickButton(() => byLabel("Actualiser"));
    await vi.waitFor(() => expect(closurePanel()).toHaveTextContent("Accès propriétaire requis"));
    expect(closurePanel()).not.toHaveTextContent(closure.user_id);
    expect(byLabel("Réessayer de charger les demandes", closurePanel())).toBeUndefined();
    await clickButton(closureRecovery);
    await vi.waitFor(() => expect(closurePanel()).toHaveTextContent("Impossible de vérifier la file des demandes de fermeture."));
    expect(finishClosure()).toBeUndefined();
    await clickButton(closureRecovery);
    await vi.waitFor(() => expect(closurePanel()).toHaveTextContent(closure.user_id));
    expect(finishClosure()).toBeDisabled();
    expect(identityReads).toBe(3);
    expect(reads().filter(url => url === api + "me" || url === queue)).toEqual([
      api + "me", queue, queue, api + "me", queue, api + "me", queue,
    ]);
  });

  it("never rereads the original closure queue after verification finds a different administrator", async () => {
    const queue = api + closureQueue;
    const newQueue = api + "console/closures?account=" + otherAdmin.id;
    let identityReads = 0;
    let refuseQueue!: (answer: Response) => void;
    const initialQueue = new Promise<Response>(resolve => { refuseQueue = resolve; });
    const reads = await openConsole(owner.roles, 200, [], { read: url => {
      if (url === api + "me") return Response.json(++identityReads === 1 ? owner : otherAdmin);
      if (url === queue) return initialQueue;
      if (url === api + overviewPath(otherAdmin.id)) return Response.json(counts);
      if (url.startsWith(api + "console/") && url.endsWith("?account=" + otherAdmin.id)) return Response.json([]);
      return undefined;
    } });
    await vi.waitFor(() => expect(reads()).toContain(queue));
    await act(async () => refuseQueue(Response.json({ error: "Connexion requise" }, { status: 401 })));
    await clickButton(closureRecovery);
    await vi.waitFor(() => expect(closurePanel()).toHaveTextContent("Aucune demande en attente de traitement."));
    expect(reads().filter(url => url === api + "me" || url === queue || url === newQueue))
      .toEqual([api + "me", queue, api + "me", newQueue]);
    expect(closureConfirmation()).toBeNull();
  });

  it.each([
    { status: 401, message: "Connexion requise" },
    { status: 403, message: "Accès propriétaire requis" },
  ])("does not bypass an HTTP $status access refusal", async ({ status, message }) => {
    const reads = await openConsole(owner.roles, status);
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent(message));
    expect(host.querySelector("#moderation")).toBeNull();
    expect(host.querySelector('a[href="#moderation"]')).toBeNull();
    expect(retryAccess()).toBeUndefined();
    expect(reads()).toEqual([api + "me", overviewUrl]);
  });

  it.each([
    { status: 401, message: "Connexion requise" },
    { status: 403, message: "Accès propriétaire requis" },
    { status: 409, message: "Session modifiée" },
  ])("rechecks the same admin before retrying an HTTP $status overview refusal", async ({ status, message }) => {
    let identityReads = 0;
    let overviewReads = 0;
    let resolveIdentity!: (response: Response) => void;
    const pendingIdentity = new Promise<Response>(resolve => { resolveIdentity = resolve; });
    const reads = await openConsole(owner.roles, 200, [], { read: (url, options) => {
      if (url === api + "me") return ++identityReads === 1 ? Response.json(owner) : pendingIdentity;
      if (url !== overviewUrl) return undefined;
      expect(options?.signal).toEqual(expect.any(AbortSignal));
      return ++overviewReads === 1 ? Response.json({ error: message }, { status }) : Response.json(counts);
    } });
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent(message));
    expect(verifySession()).toBeEnabled();
    expect(host.querySelector("#moderation")).toBeNull();
    expect(retryAccess()).toBeUndefined();
    expect(reads()).toEqual([api + "me", overviewUrl]);

    await act(async () => verifySession()!.click());
    expect(host.querySelector("#moderation")).toBeNull();
    expect(verifySession()).toBeDisabled();
    expect(reads()).toEqual([api + "me", overviewUrl, api + "me"]);

    await act(async () => resolveIdentity(Response.json(owner)));
    await vi.waitFor(() => expect(host.querySelector("#moderation")).toHaveTextContent("Signalement de recette"));
    expect(reads().slice(0, 4)).toEqual([api + "me", overviewUrl, api + "me", overviewUrl]);
    expect(reads().filter(url => url === overviewUrl)).toHaveLength(2);
  });

  it.each([
    { scenario: "a revoked role", account: { ...owner, roles: ["user"] }, text: "Accès propriétaire requis." },
    { scenario: "an expired session", account: null, text: "Identifiant" },
    { scenario: "a different administrator", account: otherAdmin, text: "Administration du compte courant" },
  ])("does not retry the old overview after confirming $scenario", async ({ account, text }) => {
    let identityReads = 0;
    const nextOverview = api + overviewPath(otherAdmin.id);
    const nextListingQueue = api + "console/listing-reports?account=" + otherAdmin.id;
    const reads = await openConsole(owner.roles, 200, [], { read: url => {
      if (url === api + "me") return ++identityReads === 1 ? Response.json(owner) : account
        ? Response.json(account) : Response.json({ error: "Connexion requise" }, { status: 401 });
      if (url === overviewUrl) return Response.json({ error: "Session modifiée" }, { status: 409 });
      if (url === nextOverview) return Response.json(counts);
      if (url === nextListingQueue) return Response.json([
        { id: "other-report", target_type: "business", target_id: "other-place", details: text, created_at: "2026-12-10" },
      ]);
      if (url.startsWith(api + "console/") && url.endsWith("?account=" + otherAdmin.id)) return Response.json([]);
      return undefined;
    } });
    await vi.waitFor(() => expect(verifySession()).toBeEnabled());
    expect(host.querySelector("#moderation")).toBeNull();
    await act(async () => verifySession()!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent(text));
    expect(reads().slice(0, 3)).toEqual([api + "me", overviewUrl, api + "me"]);
    expect(reads().filter(url => url === overviewUrl)).toHaveLength(1);
    expect(reads().some(url => url.startsWith(api + "console/") && url.endsWith("?account=" + owner.id))).toBe(false);
    if (account?.id === otherAdmin.id) {
      expect(reads()[3]).toBe(nextOverview);
      expect(reads()).toContain(nextListingQueue);
    } else {
      expect(reads()).toHaveLength(3);
      expect(host.querySelector("#moderation")).toBeNull();
    }
  });

  it("keeps the queues closed and explains an unsuccessful session verification", async () => {
    let identityReads = 0;
    const reads = await openConsole(owner.roles, 403, [], { read: url => {
      if (url !== api + "me") return undefined;
      return ++identityReads === 1 ? Response.json(owner)
        : Response.json({ error: "Service indisponible" }, { status: 503 });
    } });
    await vi.waitFor(() => expect(verifySession()).toBeEnabled());
    await act(async () => verifySession()!.click());
    await vi.waitFor(() => expect(verifySession()).toBeEnabled());
    expect([...host.querySelectorAll('[role="alert"]')].map(alert => alert.textContent).join(" "))
      .toMatch(/impossible de vérifier (?:la|votre) connexion/i);
    expect(host.querySelector("#moderation")).toBeNull();
    expect(reads()).toEqual([api + "me", overviewUrl, api + "me"]);
  });

  it("does not interpret an unrelated overview conflict as a changed session", async () => {
    const reads = await openConsole(owner.roles, 200, [], { read: url => url === overviewUrl
      ? Response.json({ error: "Données modifiées" }, { status: 409 }) : undefined });
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Données modifiées"));
    expect(verifySession()).toBeUndefined();
    expect(retryAccess()).toBeUndefined();
    expect(host.querySelector("#moderation")).toBeNull();
    expect(reads()).toEqual([api + "me", overviewUrl]);
  });

  it("keeps a session refusal closed across focus, reconnect and a cache refresh", async () => {
    const reads = await openConsole(owner.roles, 401);
    await vi.waitFor(() => expect(verifySession()).toBeEnabled());
    const wasOnline = onlineManager.isOnline();
    try {
      await act(async () => {
        focusManager.setFocused(false);
        focusManager.setFocused(true);
        onlineManager.setOnline(false);
        onlineManager.setOnline(true);
      });
      expect(reads()).toEqual([api + "me", overviewUrl]);
      await act(async () => {
        await cache.refetchQueries({ queryKey: ["qmaps-admin", owner.id, "overview"], exact: true });
      });
      expect(reads()).toEqual([api + "me", overviewUrl]);
      expect(verifySession()).toBeEnabled();
      expect(host.querySelector("#moderation")).toBeNull();
    } finally {
      await act(async () => {
        focusManager.setFocused(undefined);
        onlineManager.setOnline(wasOnline);
      });
    }
  });

  it.each(["HTTP 503", "réseau"])("retries only the admin overview when the first access check fails (%s)", async failure => {
    const overview = overviewUrl;
    let calls = 0;
    let allow!: (response: Response) => void;
    const nextOverview = new Promise<Response>(resolve => { allow = resolve; });
    const reads = await openConsole(owner.roles, 200, [], { read: url => {
      if (url !== overview) return undefined;
      if (++calls === 1) return failure === "réseau"
        ? Promise.reject(new TypeError("Réseau indisponible"))
        : Response.json({ error: "Service indisponible" }, { status: 503 });
      return nextOverview;
    } });
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("indisponible"));
    expect(host.querySelector("#moderation")).toBeNull();
    expect(reads()).toEqual([api + "me", overview]);
    expect(retryAccess()).toBeEnabled();
    await act(async () => retryAccess()!.click());
    await vi.waitFor(() => expect(host.querySelector('[role="status"]')).toHaveTextContent("Vérification des accès"));
    expect(host.querySelector("#moderation")).toBeNull();
    expect(reads()).toEqual([api + "me", overview, overview]);
    await act(async () => allow(Response.json({ places: 1, accounts: 1, media: 0, database: "PostgreSQL" })));
    await vi.waitFor(() => expect(host.querySelector("#moderation")).toHaveTextContent("Signalement de recette"));
    expect(reads().filter(url => url === overview)).toHaveLength(2);
    expect(reads().filter(url => url === api + "me")).toHaveLength(1);
  });

  const version = (label: string) => [...host.querySelectorAll("dt")]
    .find(term => term.textContent === label)?.nextElementSibling;

  it("shows separate, independently reported web and API revisions", async () => {
    const proofReads: string[] = [];
    await openConsole(owner.roles, 200, [], { read: (url, options) => {
      if (url === webRelease || url === apiRelease) {
        proofReads.push(url);
        expect(options).toEqual(expect.objectContaining({ cache: "no-store", credentials: "omit", redirect: "error" }));
      }
      return undefined;
    } });
    await vi.waitFor(() => expect(version("Version web")).toHaveTextContent(webSha));
    await vi.waitFor(() => expect(version("Version API")).toHaveTextContent(apiSha));
    expect(version("Version web")?.querySelector("a")).toHaveAttribute("href", "https://github.com/takatakca/qmaps/commit/" + webSha);
    expect(version("Version API")?.querySelector("a")).toHaveAttribute("href", "https://github.com/takatakca/qmaps/commit/" + apiSha);
    expect(proofReads.sort()).toEqual([apiRelease, webRelease].sort());
  });

  it.each([
    ["an older API", () => Response.json({ error: "Introuvable" }, { status: 404 })],
    ["HTML that returns 200", () => new Response("<html>QMAPS</html>", { headers: { "Content-Type": "text/html" } })],
    ["another component", () => Response.json({ service: "QMAPS", component: "web", sha: apiSha })],
    ["a non-string revision", () => Response.json({ service: "QMAPS", component: "api", sha: [apiSha] })],
  ])("does not use the web revision as API verification for %s", async (_scenario, makeResponse) => {
    await openConsole(owner.roles, 200, [], { read: url => url === apiRelease ? makeResponse() : undefined });
    await vi.waitFor(() => expect(version("Version web")).toHaveTextContent(webSha));
    await vi.waitFor(() => expect(version("Version API")).toHaveTextContent("Non vérifiée"));
    expect(version("Version API")?.querySelector("a")).toBeNull();
  });

  it("keeps the API proof visible if the web manifest is invalid", async () => {
    await openConsole(owner.roles, 200, [], { read: url => url === webRelease ? Response.json({ sha: "main" }) : undefined });
    await vi.waitFor(() => expect(version("Version API")).toHaveTextContent(apiSha));
    await vi.waitFor(() => expect(version("Version web")).toHaveTextContent("Non vérifiée"));
  });

  it("lets the administrator refresh a stalled release without losing the other proof", async () => {
    let apiReads = 0;
    let firstSignal: AbortSignal | null | undefined;
    vi.useFakeTimers();
    await openConsole(owner.roles, 200, [], { read: (url, options) => {
      if (url === apiRelease && ++apiReads === 1) {
        firstSignal = options?.signal;
        return new Response(new ReadableStream(), { headers: { "Content-Type": "application/json" } });
      }
    } });
    await vi.waitFor(() => expect(version("Version web")).toHaveTextContent(webSha));
    expect(version("Version API")).toHaveTextContent("Vérification…");
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(version("Version API")).toHaveTextContent("Non vérifiée");
    expect(firstSignal?.aborted).toBe(true);
    expect(version("Version web")).toHaveTextContent(webSha);
    await clickButton(() => byLabel("Actualiser"));
    await vi.waitFor(() => expect(version("Version API")).toHaveTextContent(apiSha));
    expect(apiReads).toBe(2);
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
      read: url => newReport && url === api + listingQueue ? Response.json([
        { id: "new-report", target_type: "business", target_id: "new-place", details: "Nouveau signalement de recette", created_at: "2026-11-30" },
      ]) : undefined,
    });
    await vi.waitFor(() => expect(host).toHaveTextContent("Signalement de recette"));
    const paths = [overviewPath(), listingQueue, photoQueue, closureQueue, "console/claims?account=" + owner.id];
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
    expect(reads()).toContain(api + photoQueue);
  });

  it("can retry a failed preview in place even when refreshing the report keeps the same photo", async () => {
    const reads = await openConsole(owner.roles, 200, [photo]);
    const queue = api + photoQueue;
    const image = () => host.querySelector<HTMLImageElement>('img[alt="Photo signalée de Commerce de recette"]');
    const byLabel = (label: string) => [...host.querySelectorAll("button")].find(button => button.textContent === label);
    await vi.waitFor(() => expect(image()).toHaveAttribute("src", "/api/v1/photos/" + photo.id));
    await act(async () => image()!.dispatchEvent(new Event("error")));
    await act(async () => image()!.dispatchEvent(new Event("error")));
    expect(image()).toBeNull();
    await vi.waitFor(() => expect(byLabel("Actualiser")).toBeEnabled());
    await act(async () => byLabel("Actualiser")!.click());
    await vi.waitFor(() => expect(reads().filter(url => url === queue)).toHaveLength(2));
    expect(image()).toBeNull();

    const calls = reads();
    const retry = () => byLabel("Réessayer d’afficher la photo");
    expect(retry()).toBeEnabled();
    await act(async () => retry()!.click());
    expect(image()).toHaveAttribute("src", "/api/v1/photos/" + photo.id);
    await act(async () => image()!.dispatchEvent(new Event("error")));
    expect(image()).toHaveAttribute("src", api + "console/photo-reports/" + photo.id + "/preview?account=" + owner.id);
    expect(host).not.toHaveTextContent("Impossible d’afficher la photo signalée");
    expect(host).toHaveTextContent("Conserver la photo");
    expect(reads()).toEqual(calls);
  });
});
