import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClaimQueue } from "@/components/account/OwnedClaims";

const admin = "1c94d892-3bc2-5237-99a2-71502232c0cc";
const row = {
  id: "780b1e80-27f4-4922-8629-1ea7dd0324f3", placeId: "1944a6d1-a00d-49b9-84b0-c480074e3f26",
  placeName: "Papeterie du port", contactName: "Demandeur", email: "contact@example.invalid",
  message: "Vérifier cette demande.", createdAt: "2026-12-02T01:00:00Z", approvalAvailable: true,
  reviewVersion: "a".repeat(64),
};
const queue = "/api/v1/browser/console/claims";
const account = "?account=" + admin;
const receipt = queue + "/" + row.id + account;
let host: HTMLDivElement;
let root: Root;
let cache: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  cache = new QueryClient();
  notifyManager.setNotifyFunction(callback => { act(callback); });
});
afterEach(() => {
  act(() => root.unmount());
  cache.clear();
  host.remove();
  notifyManager.setNotifyFunction(callback => callback());
  vi.unstubAllGlobals();
});

const button = (label: string) => [...host.querySelectorAll("button")].find(node => node.textContent === label);
const checkbox = () => host.querySelector<HTMLInputElement>("input[type=checkbox]")!;
const reason = () => host.querySelector("select")!;
async function click(label: string) {
  await vi.waitFor(() => expect(button(label)).toBeEnabled());
  await act(async () => button(label)!.click());
}
async function chooseReason() {
  await act(async () => {
    reason().value = "business_mismatch";
    reason().dispatchEvent(new Event("change", { bubbles: true }));
  });
}
async function mount(coded = false) {
  await act(async () => root.render(<QueryClientProvider client={cache}>
    <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <ClaimQueue userId={admin} onVerifySession={async () => false} rejectionReasonAvailable={coded} />
    </MemoryRouter>
  </QueryClientProvider>));
}

describe("version examinée de la demande de gestion", () => {
  it.each([true, false])("ne rouvre pas un dossier après un statut positif puis un reçu 404 (attribution %s)", async approval => {
    const status = approval ? "approved" : "rejected";
    const operation = approval ? "approve" : "reject";
    const submit = approval ? "Confirmer l’attribution" : "Confirmer le refus";
    const writes: unknown[] = [];
    let reads = 0;
    vi.stubGlobal("fetch", async (url: string, options: RequestInit) => {
      if (options.method === "GET" && url === queue + account) return Response.json(reads < 2 ? [row] : []);
      if (options.method === "GET" && url === receipt) {
        if (++reads === 1) return Response.json({ error: "Introuvable" }, { status: 404 });
        return Response.json({ id: row.id, status, decidedByViewer: true, attributionConfirmed: approval });
      }
      if (options.method === "POST" && url === queue + "/" + row.id + "/" + operation + account) {
        writes.push(JSON.parse(String(options.body)));
        return Response.json({ status });
      }
      throw new Error("Opération inattendue");
    });
    await mount();
    await click("Examiner la demande");
    if (!approval) await click("Refuser");
    await act(async () => checkbox().click());
    await click(submit);
    await vi.waitFor(() => expect(button("Examiner la demande")).toBeDisabled());
    expect(host).not.toHaveTextContent("Statut retourné");
    expect(host).not.toHaveTextContent(row.email);
    await click("Relire la décision");
    await vi.waitFor(() => expect(host).toHaveTextContent("Aucune demande en attente."));
    expect(host).toHaveTextContent(approval ? "La fiche a été attribuée." : "Demande refusée.");
    expect(writes).toEqual([{ confirmed: { reviewVersion: row.reviewVersion } }]);
    expect(reads).toBe(2);
  });

  it.each(["approve", "reject", "reject-with-reason"])("relit après un conflit et exige un nouvel accord pour %s", async operation => {
    const approval = operation === "approve";
    const coded = operation === "reject-with-reason";
    const path = queue + "/" + row.id + "/" + operation + account;
    const submit = approval ? "Confirmer l’attribution" : "Confirmer le refus";
    const status = approval ? "approved" : "rejected";
    const code = coded ? { rejectionCode: "business_mismatch" } : {};
    const conflict = coded ? { code: "claim_decision_conflict", error: "Dossier modifié" }
      : { error: "Le dossier a changé. Relisez la demande et confirmez à nouveau." };
    const changed = { ...row, placeName: "Papeterie du canal", reviewVersion: "b".repeat(64) };
    const writes: unknown[] = [];
    const reads: string[] = [];
    vi.stubGlobal("fetch", async (url: string, options: RequestInit) => {
      if (options.method === "GET") {
        reads.push(url);
        if (url === queue + account) return Response.json(writes.length === 2 ? [] : [writes.length ? changed : row]);
        if (url === receipt) return Response.json({ id: row.id, status, decidedByViewer: true, attributionConfirmed: approval, ...code });
      }
      if (options.method === "POST" && url === path) {
        writes.push(JSON.parse(String(options.body)));
        return writes.length === 1 ? Response.json(conflict, { status: 409 }) : Response.json({ status });
      }
      throw new Error("Opération inattendue");
    });
    await mount(coded);
    await click("Examiner la demande");
    if (!approval) await click("Refuser");
    const consent = async () => {
      if (coded) await chooseReason();
      await act(async () => checkbox().click());
      await click(submit);
    };
    await consent();
    await vi.waitFor(() => expect(host).toHaveTextContent(changed.placeName));
    expect(host).toHaveTextContent(conflict.error);
    expect(checkbox()).not.toBeChecked();
    if (coded) expect(reason()).toHaveValue("");
    expect(button(submit)).toBeDisabled();
    expect(reads).toEqual([queue + account, queue + account]);
    expect(writes).toEqual([{ confirmed: { reviewVersion: row.reviewVersion }, ...code }]);
    await consent();
    await vi.waitFor(() => expect(host).toHaveTextContent("Aucune demande en attente."));
    expect(reads).toEqual([queue + account, queue + account, receipt, queue + account]);
    expect(writes).toEqual([row, changed].map(({ reviewVersion }) => ({ confirmed: { reviewVersion }, ...code })));
  });

  it.each([
    { post: 200, viewer: true, code: undefined, retry: true },
    { post: 503, viewer: true, code: undefined, retry: true },
    { post: 503, viewer: false, code: undefined, retry: false },
    { post: 503, viewer: true, code: "contact_unverified", retry: false },
  ])("vérifie le motif du refus sans nouvel envoi (POST $post, auteur $viewer, motif $code)", async ({ post, viewer, code, retry }) => {
    const path = queue + "/" + row.id + "/reject-with-reason" + account;
    const requests: string[] = [];
    let restored = false;
    vi.stubGlobal("fetch", async (url: string, options: RequestInit) => {
      requests.push(options.method + " " + url);
      if (url === queue + account) return Response.json(restored ? [] : [row]);
      if (url === path) return post === 200
        ? Response.json({ status: "rejected", rejectionCode: "business_mismatch" })
        : Response.json({ error: "Réponse perdue" }, { status: post });
      if (url === receipt) return Response.json({ id: row.id, status: "rejected", decidedByViewer: viewer,
        attributionConfirmed: false, rejectionCode: restored ? "business_mismatch" : code });
      throw new Error("Opération inattendue");
    });
    await mount(true);
    await click("Examiner la demande");
    await click("Refuser");
    await chooseReason();
    await act(async () => checkbox().click());
    await click("Confirmer le refus");
    await vi.waitFor(() => expect(host).toHaveTextContent("Le serveur n’a pas confirmé cette décision."));
    expect(host).not.toHaveTextContent("Demande refusée.");
    const list = "GET " + queue + account;
    const read = "GET " + receipt;
    expect(requests).toEqual([list, "POST " + path, read, list]);
    expect(button("Examiner la demande")).toBeUndefined();
    if (!retry) {
      expect(button("Relire la décision")).toBeUndefined();
      return;
    }
    await mount(false);
    await vi.waitFor(() => expect(button("Relire la décision")).toBeEnabled());
    expect(button("Examiner la demande")?.matches(":enabled")).toBeFalsy();
    expect(button("Confirmer le refus")).toBeUndefined();
    restored = true;
    await click("Relire la décision");
    await vi.waitFor(() => expect(host).toHaveTextContent("Demande refusée. Motif enregistré."));
    expect(button("Relire la décision")).toBeUndefined();
    expect(requests).toEqual([list, "POST " + path, read, list, read, list]);
  });

  it("réinitialise l’accord si seule la version change pendant la relecture", async () => {
    let reviewVersion = row.reviewVersion;
    vi.stubGlobal("fetch", async () => Response.json([{ ...row, reviewVersion }]));
    await mount();
    await click("Examiner la demande");
    await act(async () => checkbox().click());
    expect(checkbox()).toBeChecked();
    reviewVersion = "b".repeat(64);
    await act(async () => { await cache.refetchQueries(); });
    await vi.waitFor(() => expect(checkbox()).not.toBeChecked());
    expect(button("Confirmer l’attribution")).toBeDisabled();
  });

  it.each([true, false])("annule un refus si la disponibilité du motif change (initialement %s)", async coded => {
    const requests: string[] = [];
    vi.stubGlobal("fetch", async (_url: string, options: RequestInit) => {
      requests.push(options.method!);
      return Response.json([row]);
    });
    await mount(coded);
    await click("Examiner la demande");
    await click("Refuser");
    if (coded) await chooseReason();
    await act(async () => checkbox().click());
    expect(button("Confirmer le refus")).toBeEnabled();
    await mount(!coded);
    expect(checkbox()).not.toBeChecked();
    expect(button("Confirmer le refus")).toBeDisabled();
    await mount(coded);
    if (coded) expect(reason()).toHaveValue("");
    expect(checkbox()).not.toBeChecked();
    expect(button("Confirmer le refus")).toBeDisabled();
    expect(requests).toEqual(["GET"]);
  });

  it("oublie le motif et l’accord si une demande non versionnée change", async () => {
    let message = row.message;
    vi.stubGlobal("fetch", async () => Response.json([{ ...row, reviewVersion: undefined, message }]));
    await mount(true);
    await click("Examiner la demande");
    await click("Refuser");
    await chooseReason();
    await act(async () => checkbox().click());
    await act(async () => { await cache.refetchQueries(); });
    expect(checkbox()).toBeChecked();
    message = "Le demandeur a fourni de nouvelles précisions.";
    await act(async () => { await cache.refetchQueries(); });
    await vi.waitFor(() => expect(host).toHaveTextContent(message));
    expect(checkbox()).not.toBeChecked();
    expect(reason()).toHaveValue("");
    expect(button("Confirmer le refus")).toBeDisabled();
  });

  it.each([true, false])("relit sans rejouer le refus après un changement de protocole (version initiale %s)", async versioned => {
    const writes: unknown[] = [];
    const reads: string[] = [];
    const code = { rejectionCode: "business_mismatch" };
    const legacy = { ...row, reviewVersion: undefined };
    vi.stubGlobal("fetch", async (url: string, options: RequestInit) => {
      if (options.method === "GET") {
        reads.push(url);
        if (url === queue + account) return Response.json(writes.length === 2 ? [] :
          [versioned === (writes.length === 0) ? row : legacy]);
        if (url === receipt) return Response.json({ id: row.id, status: "rejected", decidedByViewer: true,
          attributionConfirmed: false, ...code });
      }
      if (options.method === "POST" && url === queue + "/" + row.id + "/reject-with-reason" + account) {
        writes.push(JSON.parse(String(options.body)));
        return writes.length === 1
          ? Response.json({ error: versioned ? "Confirmation de la vérification requise" :
            "Actualisez la console et confirmez la version examinée de la demande." }, { status: 400 })
          : Response.json({ status: "rejected" });
      }
      throw new Error("Opération inattendue");
    });
    await mount(true);
    await click("Examiner la demande");
    await click("Refuser");
    const reject = async () => {
      await chooseReason();
      await act(async () => checkbox().click());
      await click("Confirmer le refus");
    };
    await reject();
    await vi.waitFor(() => expect(reads).toEqual([queue + account, queue + account]));
    expect(writes).toHaveLength(1);
    expect(checkbox()).not.toBeChecked();
    expect(reason()).toHaveValue("");
    expect(button("Confirmer le refus")).toBeDisabled();
    await reject();
    await vi.waitFor(() => expect(host).toHaveTextContent("Aucune demande en attente."));
    expect(reads).toEqual([queue + account, queue + account, receipt, queue + account]);
    const modern = { confirmed: { reviewVersion: row.reviewVersion }, ...code };
    const old = { confirmed: true, ...code };
    expect(writes).toEqual(versioned ? [modern, old] : [old, modern]);
  });

  it.each([null, 123, "a".repeat(63), "G".repeat(64), "a".repeat(64) + "\n"])(
    "refuse une version invalide %j au lieu du mode historique", async reviewVersion => {
      vi.stubGlobal("fetch", async () => Response.json([{ ...row, reviewVersion }]));
      await mount();
      await vi.waitFor(() => expect(host).toHaveTextContent("Impossible de vérifier la file de demandes."));
      expect(button("Examiner la demande")).toBeUndefined();
    });
});
