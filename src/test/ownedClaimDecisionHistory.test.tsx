import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { focusManager, onlineManager, notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnedWorkspace from "@/pages/OwnedWorkspace";

const api = "/api/v1/browser/";
const admin = { id: "85cfae67-c5ab-415c-aec0-d9afd4e46d72", handle: "admin-recette", roles: ["admin"] };
const other = "2e36299b-65d3-454f-84a5-1ab5c8932114";
const approval = { id: "e203f15d-9c92-4b92-8d9b-9faf6c991ab1", placeId: "70cfdb5f-7532-40a7-97e0-32f99bd66076",
  placeName: "Commerce approuvé en recette", status: "approved", reviewedAt: "2026-12-10T13:05:00Z" };
const rejection = { id: "506af76e-4d66-4fe9-996d-f4fc3d45eb11", placeId: null, placeName: null,
  status: "rejected", reviewedAt: "2026-12-10T12:10:00Z" };
const scope = "?account=" + admin.id;
const overview = api + "console" + scope;
const queue = api + "console/claims" + scope;
const history = api + "console/claim-decisions" + scope;
const rx = (id: string) => api + "console/claims/" + id + scope;
const list = () => ({ account: admin.id, items: [approval, rejection] });
const receipt = { id: approval.id, status: "approved", decidedByViewer: true, attributionConfirmed: false };
const byName = (name: string) => [...host.querySelectorAll("button")].find(button => button.textContent?.trim() === name);
const panel = () => host.querySelector('[aria-label="Mes décisions récentes"]');
const result = () => host.querySelector('[aria-label="Reçu de décision"]');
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

async function render() {
  await act(async () => root.render(<QueryClientProvider client={cache}>
    <MemoryRouter initialEntries={["/console"]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <OwnedWorkspace />
    </MemoryRouter>
  </QueryClientProvider>));
}
async function open(handler: (url: string) => Response | Promise<Response> | undefined, flag = true,
  readyText = "Aucune demande en attente.", postUrl?: string | string[]) {
  const dispatch = vi.fn(async (url: string, req?: RequestInit) => {
    const isPost = Array.isArray(postUrl) ? postUrl.includes(url) : url === postUrl;
    expect(req?.method ?? "GET").toBe(isPost ? "POST" : "GET");
    const override = handler(url);
    if (override) return override;
    if (url === api + "me") return Response.json(admin);
    if (url === overview) return Response.json({ places: 1, accounts: 1, media: 0, database: "PostgreSQL",
      ...(flag ? { claim_decision_history_available: true } : {}) });
    if (url === "/qmaps-release.json") return Response.json({ sha: "a".repeat(40) });
    if (url === "/api/v1/release") return Response.json({ service: "QMAPS", component: "api", sha: "b".repeat(40) });
    if (url === queue || /\/console\/(?:closures|listing-reports|photo-reports)\?account=/.test(url)) return Response.json([]);
    throw new Error("Requête inattendue " + url);
  });
  vi.stubGlobal("fetch", dispatch);
  await render();
  await vi.waitFor(() => expect(host).toHaveTextContent(readyText));
  return () => dispatch.mock.calls.map(([u]) => u).filter(u => u === history || u.startsWith(api + "console/claims/"));
}
async function click(text: string, position = 0) {
  const button = () => [...host.querySelectorAll("button")].filter(b => b.textContent?.trim() === text)[position];
  await vi.waitFor(() => expect(button()).toBeEnabled());
  await act(async () => button().click());
}

describe("recent claim decisions from the administrator's account", () => {
  it("keeps the second alert when history confirms the first of two pending checks", async () => {
    const second = { ...approval, id: rejection.id, placeName: "Nouvelle demande pour la même fiche" };
    const rows = [approval, second].map(({ id, placeName, placeId, reviewedAt }) => ({
      id, placeName, placeId, createdAt: reviewedAt, contactName: "Demandeur", email: "revue@example.test", message: "En recette",
    }));
    const post = (id: string) => api + "console/claims/" + id + "/approve" + scope;
    let reviewingHistory = false;
    const reads = await open(url => {
      if (url === queue) return Response.json(rows);
      if (url === post(approval.id) || url === post(second.id)) return Response.json({ status: "approved" });
      if (url === history) {
        reviewingHistory = true;
        return Response.json({ account: admin.id, items: [approval, second] });
      }
      const row = rows.find(item => url === rx(item.id));
      if (row) return reviewingHistory ? Response.json({ ...receipt, id: row.id }) : Response.json({}, { status: 503 });
    }, true, "Examiner la demande", [post(approval.id), post(second.id)]);
    for (const index of [0, 1]) {
      await click("Examiner la demande", index);
      await act(async () => host.querySelector<HTMLInputElement>('[aria-labelledby="qmaps-claims-title"] input[type="checkbox"]')!.click());
      await click("Confirmer l’attribution");
    }
    await click("Décisions récentes");
    await click("Relire le reçu");
    expect(host).not.toHaveTextContent("Le résultat reste à vérifier pour " + approval.placeName);
    expect(host).toHaveTextContent("Le résultat reste à vérifier pour " + second.placeName);
    expect(host).toHaveTextContent("Le serveur n’a pas confirmé cette décision.");
    await click("Relire le reçu", 1);
    expect(byName("Relire la décision")).toBeUndefined();
    expect(host).not.toHaveTextContent("Le serveur n’a pas confirmé cette décision.");
    expect(reads()).toEqual([post(approval.id), rx(approval.id), post(second.id), rx(second.id), history, rx(approval.id), rx(second.id)]);
  });
  it.each(["approved", "rejected", "cancelled"])("reconciles only the matching pending check from history (%s)", async scenario => {
    const coded = scenario === "rejected";
    const status = coded ? "rejected" : "approved";
    const pending = { id: approval.id, placeId: approval.placeId, placeName: approval.placeName,
      contactName: "Demandeur", email: "revue@example.test", message: "En recette", createdAt: approval.reviewedAt,
      reviewVersion: "a".repeat(64) };
    const post = api + "console/claims/" + approval.id + (coded ? "/reject-with-reason" : "/approve") + scope;
    const exact = { ...receipt, status, ...(coded ? { rejectionCode: "business_mismatch" } : {}) };
    let finish!: (response: Response) => void;
    const responses = [
      Response.json({}, { status: 503 }),
      Response.json({ ...exact, decidedByViewer: false }),
      ...(coded ? [Response.json({ ...receipt, status }), Response.json({ ...exact, rejectionCode: "contact_unverified" })] : []),
      new Promise<Response>(resolve => { finish = resolve; }),
    ];
    const reads = await open(url => {
      if (url === overview) return Response.json({ places: 1, accounts: 1, media: 0, database: "PostgreSQL",
        claim_decision_history_available: true, claim_rejection_reason_available: true });
      if (url === queue) return Response.json([pending]);
      if (url === post) return Response.json({ status });
      if (url === history) return Response.json({ account: admin.id, items: [rejection, { ...approval, status }] });
      if (url === rx(rejection.id)) return Response.json({ ...receipt, id: rejection.id, status: "rejected" });
      if (url === rx(approval.id)) return responses.shift() ?? Response.json(exact);
    }, true, "Examiner la demande", post);

    await click("Examiner la demande");
    if (coded) {
      await click("Refuser");
      const reason = host.querySelector<HTMLSelectElement>('select[name="claim-rejection-code"]')!;
      act(() => { reason.value = "business_mismatch"; reason.dispatchEvent(new Event("change", { bubbles: true })); });
    }
    await act(async () => host.querySelector<HTMLInputElement>('[aria-labelledby="qmaps-claims-title"] input[type="checkbox"]')!.click());
    await click(coded ? "Confirmer le refus" : "Confirmer l’attribution");
    const retry = () => byName("Relire la décision");
    const alert = "Le serveur n’a pas confirmé cette décision.";
    await click("Décisions récentes");
    expect(retry()).toBeEnabled();
    await click("Relire le reçu");
    expect(result()).toHaveTextContent("Demande refusée");
    expect(host).toHaveTextContent(alert);
    await click("Relire le reçu", 1);
    expect(result()).toBeNull();
    expect(retry()).toBeEnabled();
    if (coded) {
      await click("Relire le reçu", 1);
      expect(result()).toHaveTextContent("Demande refusée");
      expect(retry()).toBeEnabled();
      await click("Relire le reçu", 1);
      expect(result()).toHaveTextContent("Coordonnées non confirmées");
      expect(retry()).toBeEnabled();
    }
    await click("Relire le reçu", 1);
    if (scenario === "cancelled") {
      expect(retry()).toBeDisabled();
      await click("Fermer les décisions récentes");
      await act(async () => finish(Response.json(exact)));
      expect(retry()).toBeEnabled();
      await click("Relire la décision");
    } else {
      await act(async () => finish(Response.json(exact)));
      expect(result()).toHaveTextContent(coded ? "Fiche incorrecte" : "Demande approuvée");
      await click("Fermer les décisions récentes");
    }
    expect(retry()).toBeUndefined();
    expect(host).not.toHaveTextContent(alert);
    expect(host).not.toHaveTextContent("Le résultat reste à vérifier");
    expect(byName("Examiner la demande")).toBeUndefined();
    expect(reads().filter(url => url === post)).toHaveLength(1);
  });
  it.each(["same", "hidden", "other", "rejected", "late", "unverified"])("keeps claim attribution current across a transfer (%s)", async scenario => {
    const transfer = { id: "7d551dea-b636-4a8c-8841-a49c5f0f32a4", placeId: approval.placeId.toUpperCase(),
      placeName: approval.placeName, currentOwnerId: other, requestedOwnerId: admin.id,
      reason: null, createdAt: approval.reviewedAt, approvalAvailable: true };
    const row = scenario === "hidden" ? { ...approval, placeId: null, placeName: null }
      : scenario === "other" ? { ...approval, placeId: other } : scenario === "rejected" ? rejection : approval;
    const transfers = api + "console/owner-transfers";
    const confirm = transfers + "/" + transfer.id + "/approve" + scope;
    let resolveTransfer!: (value: Response) => void;
    let resolveClaim!: (value: Response) => void;
    let writes = 0;
    let verifications = 0;
    const transferred = () => Response.json({ ...transfer, status: "approved", decidedByViewer: true,
      attributionConfirmed: true, note: null, decidedAt: approval.reviewedAt });
    const current = () => Response.json({ ...receipt, attributionConfirmed: true });
    const reads = await open(url => {
      if (url === overview) return Response.json({ places: 2, accounts: 3, media: 0, database: "PostgreSQL",
        claim_decision_history_available: true, owner_transfers_available: true });
      if (url === history) return Response.json({ account: admin.id, items: [row] });
      if (url === rx(rejection.id)) return Response.json({ ...receipt, id: rejection.id, status: "rejected", rejectionCode: "contact_unverified" });
      if (url === rx(approval.id)) {
        if (writes) return Response.json(receipt);
        return scenario === "late" ? new Promise<Response>(resolve => { resolveClaim = resolve; }) : current();
      }
      if (url === transfers + "/" + transfer.id + scope) return ++verifications === 1 ? Response.json({}) : transferred();
      if (url === transfers + scope) return Response.json(writes ? [] : [transfer]);
      if (url === confirm) {
        writes++;
        return new Promise<Response>(resolve => { resolveTransfer = resolve; });
      }
    }, true, "Examiner le transfert", confirm);

    await click("Décisions récentes");
    await click("Relire le reçu");
    if (scenario !== "late" && scenario !== "rejected") expect(result()).toHaveTextContent("actuelle est confirmée");
    await click("Examiner le transfert");
    await click("Approuver le transfert");
    await act(async () => host.querySelector<HTMLInputElement>('[aria-labelledby="qmaps-owner-transfers-title"] input[type="checkbox"]')!.click());
    await click("Confirmer le transfert");
    const affected = scenario !== "other" && scenario !== "rejected";
    expect(byName("Relire le reçu")?.disabled).toBe(affected);
    if (affected) expect(panel()).not.toHaveTextContent("actuelle est confirmée");
    if (scenario === "unverified") {
      await act(async () => resolveTransfer(Response.json({})));
      expect(verifications).toBe(1);
      expect(result()).toHaveTextContent("Vérifiez d’abord le reçu du transfert.");
      expect(byName("Relire le reçu")).toBeDisabled();
      await click("Relire le reçu du transfert");
      expect(verifications).toBe(2);
    } else await act(async () => resolveTransfer(transferred()));
    if (scenario === "late") await act(async () => resolveClaim(current()));
    expect(host).toHaveTextContent("Transfert approuvé et attribution confirmée");
    expect(reads()).toEqual([history, rx(row.id)]);
    if (affected) {
      expect(result()).toHaveTextContent("Demande approuvée");
      expect(result()).not.toHaveTextContent("actuelle est confirmée");
      expect(result()).toHaveTextContent("Relisez le reçu pour vérifier l’attribution.");
      await click("Relire le reçu");
      expect(result()).toHaveTextContent("L’attribution actuelle n’est pas confirmée par ce reçu.");
      expect(reads()).toEqual([history, rx(row.id), rx(row.id)]);
    } else {
      expect(result()).toHaveTextContent(scenario === "other" ? "actuelle est confirmée" : "Coordonnées non confirmées");
    }
    expect(writes).toBe(1);
  });

  it("opens an archived decision after a fresh console load without treating it as current ownership", async () => {
    const reads = await open(url => url === history ? Response.json(list()) : url === rx(approval.id) ? Response.json(receipt)
      : url === rx(rejection.id) ? Response.json({ id: rejection.id, status: "rejected", decidedByViewer: true,
        attributionConfirmed: false, rejectionCode: "contact_unverified" }) : undefined);
    expect(reads()).toEqual([]);
    await click("Décisions récentes");
    expect(panel()).toHaveTextContent(approval.placeName);
    expect(panel()).toHaveTextContent("Fiche non disponible");
    expect(panel()).not.toHaveTextContent("Coordonnées non confirmées");
    expect(reads()).toEqual([history]);
    await click("Relire le reçu");
    expect(result()).toHaveTextContent("Demande approuvée");
    expect(result()).toHaveTextContent("L’attribution actuelle n’est pas confirmée par ce reçu.");
    expect(reads()).toEqual([history, rx(approval.id)]);
    await click("Relire le reçu", 1);
    expect(result()).toHaveTextContent("Coordonnées non confirmées");
    expect(reads()).toEqual([history, rx(approval.id), rx(rejection.id)]);
  });
  it.each([false, true])("keeps the exact receipt with its row without claiming the old listing name is current (confirmed=%s)", async confirmed => {
    const row = confirmed ? { ...approval, placeId: null, placeName: null } : approval;
    const reads = await open(url => url === history ? Response.json({ account: admin.id, items: [rejection, row] })
      : url === rx(approval.id) ? Response.json({ ...receipt, attributionConfirmed: confirmed }) : undefined);
    await click("Décisions récentes");
    await click("Relire le reçu", 1);
    expect(result()).toHaveTextContent(confirmed ? "est confirmée par ce reçu" : "n’est pas confirmée par ce reçu");
    expect(result()).not.toHaveTextContent(row.placeName ?? "Fiche non disponible");
    expect(result()?.closest("li")).toBe(panel()?.querySelectorAll("li")[1]);
    expect(reads()).toEqual([history, rx(approval.id)]);
  });
  it.each(["approved", "rejected"])("retires only the stale request after verifying its %s receipt", async status => {
    const pending = { id: approval.id, placeId: approval.placeId, placeName: approval.placeName,
      contactName: "Premier demandeur", email: "revue@example.test", message: "Demande en recette", createdAt: "2026-12-10T11:00:00Z" };
    const next = { ...pending, id: rejection.id, contactName: "Autre demandeur" };
    const exact = { ...receipt, status };
    const readReceipt = vi.fn(() => Response.json(exact))
      .mockImplementationOnce(() => Response.json({ ...exact, decidedByViewer: false }));
    const reads = await open(url => url === queue ? Response.json([pending, next])
      : url === history ? Response.json({ account: admin.id, items: [{ ...approval, status }] })
      : url === rx(approval.id) ? readReceipt() : undefined, true, "Examiner la demande");

    await click("Examiner la demande");
    await act(async () => host.querySelector<HTMLInputElement>('[aria-labelledby="qmaps-claims-title"] input[type="checkbox"]')!.click());
    await click("Décisions récentes");
    expect(byName("Confirmer l’attribution")).toBeEnabled();
    await click("Relire le reçu");
    expect(panel()).toHaveTextContent("Impossible de vérifier le reçu de cette décision.");
    expect(byName("Confirmer l’attribution")).toBeEnabled();
    expect(host).toHaveTextContent(pending.contactName);

    await click("Relire le reçu");
    expect(result()).toHaveTextContent(status === "approved" ? "Demande approuvée" : "Demande refusée");
    expect(byName("Confirmer l’attribution")).toBeUndefined();
    expect(host).not.toHaveTextContent(pending.contactName);
    expect(byName("Actualiser les demandes")).toBeEnabled();
    await click("Fermer les décisions récentes");
    await click("Examiner la demande");
    expect(host).toHaveTextContent(next.contactName);
    expect(byName("Confirmer l’attribution")).toBeDisabled();
    expect(reads()).toEqual([history, rx(approval.id), rx(approval.id)]);
  });
  it("recovers the decision list after a stalled history read", async () => {
    let finishLate: ((response: Response) => void) | undefined;
    const readList = vi.fn(async () => Response.json(list())).mockImplementationOnce(() =>
      new Promise<Response>(resolve => { finishLate = resolve; }));
    const reads = await open(url => url === history ? readList() : undefined);
    vi.useFakeTimers();
    try {
      await act(async () => byName("Décisions récentes")!.click());
      expect(byName("Actualiser les décisions")).toBeDisabled();
      await act(async () => vi.advanceTimersByTimeAsync(8_100));
      expect(byName("Actualiser les décisions")).toBeEnabled();
      expect(panel()).toHaveTextContent("Impossible de vérifier les décisions récentes.");
      expect(reads()).toEqual([history]);

      await act(async () => byName("Actualiser les décisions")!.click());
      expect(panel()).toHaveTextContent(approval.placeName);
      await act(async () => finishLate?.(Response.json({ account: admin.id, items: [] })));
      expect(panel()).toHaveTextContent(approval.placeName);
      expect(panel()).not.toHaveTextContent("Aucune décision récente de ce compte.");
      expect(reads()).toEqual([history, history]);
    } finally {
      vi.useRealTimers();
    }
  });
  it.each(["focus", "reconnect", "late", "hidden", "reassigned", "rejection"])(
    "keeps a decision but rechecks its attribution after another tab could have changed it (%s)", async scenario => {
      const rejected = scenario === "rejection";
      const row = rejected ? rejection : scenario === "hidden" ? { ...approval, placeId: null, placeName: null } : approval;
      const exact = rx(row.id);
      const initial = scenario !== "reassigned";
      let count = 0;
      let release!: (response: Response) => void;
      const snapshot = () => Response.json({ ...receipt, attributionConfirmed: initial });
      const reads = await open(url => {
        if (url === history) return Response.json({ account: admin.id, items: [row] });
        if (url !== exact) return;
        if (rejected) return Response.json({ ...receipt, id: row.id, status: "rejected", rejectionCode: "contact_unverified" });
        if (++count > 1) return Response.json({ ...receipt, attributionConfirmed: !initial });
        return scenario === "late" ? new Promise<Response>(resolve => { release = resolve; }) : snapshot();
      });
      await click("Décisions récentes");
      await click("Relire le reçu");
      if (scenario === "late") expect(panel()).toHaveTextContent("Vérification du reçu exact");
      else expect(result()).toHaveTextContent(rejected ? "Coordonnées non confirmées"
        : initial ? "actuelle est confirmée" : "actuelle n’est pas confirmée");

      const online = onlineManager.isOnline();
      try {
        if (scenario === "reconnect") {
          await act(async () => onlineManager.setOnline(false));
          await act(async () => onlineManager.setOnline(true));
        } else {
          await act(async () => focusManager.setFocused(false));
          await act(async () => focusManager.setFocused(true));
        }
        if (scenario === "late") await act(async () => release(snapshot()));
        expect(reads()).toEqual([history, exact]);
        if (rejected) {
          expect(result()).toHaveTextContent("Coordonnées non confirmées");
          expect(result()).not.toHaveTextContent("La gestion a pu changer");
          return;
        }
        expect(result()).toHaveTextContent("Demande approuvée");
        expect(result()).not.toHaveTextContent("L’attribution actuelle");
        expect(result()).toHaveTextContent("Relisez le reçu pour vérifier l’attribution.");
        await click("Relire le reçu");
        expect(result()).toHaveTextContent(initial ? "actuelle n’est pas confirmée" : "actuelle est confirmée");
        expect(reads()).toEqual([history, exact, exact]);
      } finally {
        await act(async () => { focusManager.setFocused(undefined); onlineManager.setOnline(online); });
      }
    },
  );

  it("recovers the exact decision receipt after a stalled history read", async () => {
    const exact = rx(approval.id);
    let finishLate: ((response: Response) => void) | undefined;
    const readReceipt = vi.fn(async () => Response.json(receipt)).mockImplementationOnce(() =>
      new Promise<Response>(resolve => { finishLate = resolve; }));
    const reads = await open(url => url === history ? Response.json(list()) : url === exact ? readReceipt() : undefined);
    await click("Décisions récentes");
    vi.useFakeTimers();
    try {
      await act(async () => byName("Relire le reçu")!.click());
      expect(byName("Relire le reçu")).toBeDisabled();
      await act(async () => vi.advanceTimersByTimeAsync(8_100));
      expect(byName("Relire le reçu")).toBeEnabled();
      expect(panel()).toHaveTextContent("Impossible de vérifier le reçu de cette décision.");
      expect(panel()).toHaveTextContent(approval.placeName);
      expect(reads()).toEqual([history, exact]);

      await act(async () => byName("Relire le reçu")!.click());
      expect(result()).toHaveTextContent("L’attribution actuelle n’est pas confirmée par ce reçu.");
      await act(async () => finishLate?.(Response.json({ ...receipt, attributionConfirmed: true })));
      expect(result()).toHaveTextContent("L’attribution actuelle n’est pas confirmée par ce reçu.");
      expect(reads()).toEqual([history, exact, exact]);
    } finally {
      vi.useRealTimers();
    }
  });
  it.each(["foreign account", "duplicate", "pending", "unbounded"])("never renders a malformed list (%s)", async mode => {
    const invalid = mode === "foreign account" ? { ...list(), account: other }
      : mode === "duplicate" ? { ...list(), items: [approval, approval] }
      : mode === "pending" ? { ...list(), items: [{ ...approval, status: "pending" }] }
      : { ...list(), items: Array.from({ length: 26 }, () => approval) };
    const reads = await open(url => url === history ? Response.json(invalid) : undefined);
    await click("Décisions récentes");
    expect(panel()).toHaveTextContent("Impossible de vérifier les décisions récentes.");
    expect(panel()).not.toHaveTextContent(approval.placeName);
    expect(byName("Relire le reçu")).toBeUndefined();
    expect(reads()).toEqual([history]);
  });
  it.each(["item", "author", "status"])("requires the settled exact receipt (%s)", async mode => {
    let valid = false;
    const bad = mode === "item" ? { ...receipt, id: rejection.id }
      : mode === "author" ? { ...receipt, decidedByViewer: false } : { ...receipt, status: "rejected" };
    const reads = await open(url => url === history ? Response.json(list())
      : url === rx(approval.id) ? Response.json(valid ? receipt : bad) : undefined);
    await click("Décisions récentes");
    await click("Relire le reçu");
    expect(result()).toBeNull();
    expect(panel()).toHaveTextContent("Impossible de vérifier le reçu de cette décision.");
    valid = true;
    await click("Relire le reçu");
    expect(result()).toHaveTextContent("Demande approuvée");
    expect(reads()).toEqual([history, rx(approval.id), rx(approval.id)]);
  });
  it("hides private rows after a refused receipt until the same admin and history are reread", async () => {
    const reads = await open(url => url === history ? Response.json(list()) : url === rx(approval.id)
      ? Response.json({ error: "Session modifiée" }, { status: 409 }) : undefined);
    await click("Décisions récentes");
    await click("Relire le reçu");
    expect(host).not.toHaveTextContent(approval.placeName);
    expect(panel()).toBeNull();
    await click("Vérifier ma connexion");
    expect(panel()).toBeNull();
    expect(reads()).toEqual([history, rx(approval.id)]);
    await click("Décisions récentes");
    expect(panel()).toHaveTextContent(approval.placeName);
    expect(reads()).toEqual([history, rx(approval.id), history]);
  });
  it("does not read private history on an older API without the capability", async () => {
    const reads = await open(() => undefined, false);
    expect(byName("Décisions récentes")).toBeUndefined();
    expect(reads()).toEqual([]);
  });
  it("leaves the pending queue usable if a rolling API returns a 404 for the new history", async () => {
    const reads = await open(url => url === history ? Response.json({ error: "Introuvable" }, { status: 404 }) : undefined);
    await click("Décisions récentes");
    expect(panel()).toHaveTextContent("L’historique des décisions n’est pas disponible sur ce serveur.");
    expect(host).toHaveTextContent("Aucune demande en attente.");
    expect(reads()).toEqual([history]);
  });
});
