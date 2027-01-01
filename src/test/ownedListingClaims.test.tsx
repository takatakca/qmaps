import { readClaim } from "../../server/claims.mjs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ownedAdminQueryKey } from "@/lib/ownedAdminQueries";
import OwnedWorkspace from "@/pages/OwnedWorkspace";

const api = "/api/v1/browser/";
const placeId = "1944a6d1-a00d-49b9-84b0-c480074e3f26";
const claimId = "780b1e80-27f4-4922-8629-1ea7dd0324f3";
const viewer = { id: "1c94d892-3bc2-5237-99a2-71502232c0cc", handle: "qa-viewer", roles: ["user"] };
const account = "?account=" + viewer.id;
const resource = api + "places/" + placeId;
const placePath = resource + account;
const claimPath = resource + "/claim" + account;
const claimPage = `/compte?fiche=${placeId}&mode=revendication`;
const claimContact = {
  contactName: "Responsable de recette", email: "revue@example.test",
  message: "Je suis responsable de cet établissement.",
};
const requestUuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const otherRequestId = "f735c0a0-3d74-4286-9a47-d2561355f081";
const keyedClaim = { ...claimContact, requestId: expect.stringMatching(requestUuid) };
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
  vi.useRealTimers();
});

async function open(path = claimPage) {
  await act(async () => root.render(
    <QueryClientProvider client={cache}>
      <MemoryRouter initialEntries={[path]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <OwnedWorkspace />
      </MemoryRouter>
    </QueryClientProvider>,
  ));
}

function button(text: string) {
  return [...host.querySelectorAll("button")].find(item => item.textContent === text);
}

describe("claiming a QMAPS listing", () => {
  it.each(["admissible", "attribuée", "transférée", "indéterminée", "introuvable"])(
    "conserve le motif du refus et ne conseille un nouvel envoi que si la fiche le permet (%s)", async state => {
      const manages = state === "transférée";
      const eligible = state === "admissible";
      const request = vi.fn(async (url: string, options: RequestInit) => {
        expect(options.method).toBe("GET");
        if (url === api + "me") return Response.json(viewer);
        if (url === placePath) {
          if (state === "introuvable") return Response.json({ error: "Fiche introuvable" }, { status: 404 });
          return Response.json({ id: placeId, name: "Restaurant Pilote", city: "Montréal",
            claimable: state === "indéterminée" ? undefined : eligible });
        }
        if (url === claimPath) return Response.json({
          status: "rejected", rejectionCode: "contact_unverified", managementAvailable: manages,
        });
        throw new Error("Unexpected claim request");
      });
      vi.stubGlobal("fetch", request);
      await open();
      await vi.waitFor(() => expect(host).toHaveTextContent("Votre demande n’a pas été approuvée."));
      const advice = "Vérifiez vos coordonnées de contact avant de soumettre une nouvelle demande.";
      if (eligible) {
        expect(host).toHaveTextContent(advice);
        expect(button("Soumettre une nouvelle demande")).toBeEnabled();
      } else {
        expect(host).not.toHaveTextContent(advice);
        expect(host).toHaveTextContent("Coordonnées non confirmées");
        expect(host.querySelector("form")).toBeNull();
      }
      expect(!!host.querySelector('a[href*="mode=gestion"]')).toBe(manages);
    },
  );

  it.each([
    { receipt: { status: "rejected", rejectionCode: "relationship_evidence_missing" }, shown: true },
    { receipt: { status: "rejected", reason: "superseded", rejectionCode: "relationship_evidence_missing" }, shown: false },
    { receipt: { status: "pending", rejectionCode: "relationship_evidence_missing" }, shown: false },
    { receipt: { status: "rejected", rejectionCode: "<b>Détail interne à ne pas afficher</b>" }, shown: false },
  ])("shows only a recognized reason from the exact applicant decision ($receipt.status/$shown)", async ({ receipt, shown }) => {
    const request = vi.fn(async (url: string, options: RequestInit) => {
      expect(options.method).toBe("GET");
      if (url === api + "me") return Response.json(viewer);
      if (url === placePath) return Response.json({ id: placeId, name: "Restaurant Pilote", city: "Montréal", claimable: true });
      if (url === claimPath) return Response.json({ ...receipt, admin_note: "Note réservée à la console" });
      throw new Error("Unexpected claim request");
    });
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(host).toHaveTextContent(receipt.status === "pending" ? "en cours de vérification" :
      "reason" in receipt ? "La fiche a été attribuée à une autre personne." : "Votre demande n’a pas été approuvée."));
    const help = "Indiquez comment QMAPS peut vérifier votre lien avec le commerce.";
    if (shown) expect(host).toHaveTextContent(help); else expect(host).not.toHaveTextContent(help);
    expect(host).not.toHaveTextContent("Note réservée à la console");
    expect(host).not.toHaveTextContent("Détail interne à ne pas afficher");
  });

  it("does not deny current management when the new transferee still has a pending historic claim", async () => {
    const place = { id: placeId, name: "Commerce transféré de recette", city: "Montréal", claimable: false };
    const managedPath = `/compte?onglet=commerces&fiche=${placeId}&mode=gestion`;
    const manageReads: string[] = [];
    let manages = true;
    let holdClaim = false;
    let completeClaim!: () => void;
    const delayedClaim = new Promise<void>(resolve => { completeClaim = resolve; });
    const receiptQuery = vi.fn(async (statement: string, args: string[]) => {
      expect(statement).toContain("AS management_available");
      expect(args).toEqual([placeId]);
      return { rows: [{ status: "pending", management_available: manages, claim_id: claimId, withdrawn: false }] };
    });
    const request = vi.fn(async (url: string, options: RequestInit) => {
      expect(options.method).toBe("GET");
      if (url === api + "me") return Response.json(viewer);
      if (url === placePath) return Response.json(place);
      if (url === claimPath) {
        if (holdClaim) await delayedClaim;
        return Response.json(await readClaim({ query: receiptQuery }, placeId, { includeWithdrawal: true, canWithdraw: true }));
      }
      if (url === api + "me/places" + account) return Response.json(manages ? [place] : []);
      if (url === resource + "/profile" + account) {
        manageReads.push(url);
        return Response.json({ id: placeId, name: place.name, description: null });
      }
      return Response.json([]);
    });
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(host).toHaveTextContent("Votre demande est en cours de vérification."));
    expect(receiptQuery).toHaveBeenCalledTimes(1);
    const managementLink = () => host.querySelector<HTMLAnchorElement>(`a[href="${managedPath}"]`);
    expect(button("Retirer ma demande")).toBeEnabled();
    expect(host).not.toHaveTextContent("Vous ne pouvez pas encore gérer cette fiche.");
    expect(managementLink()).toHaveTextContent("Gérer cette fiche");
    await act(async () => managementLink()!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Modifier ma fiche"));
    expect(manageReads).toHaveLength(1);

    await act(async () => root.render(null));
    await open();
    await vi.waitFor(() => expect(managementLink()).toHaveTextContent("Gérer cette fiche"));
    holdClaim = true;
    await act(async () => button("Actualiser le statut")!.click());
    await vi.waitFor(() => expect(managementLink()).toBeNull());

    manages = false;
    await act(async () => completeClaim());
    await vi.waitFor(() => expect(button("Retirer ma demande")).toBeEnabled());
    expect(host).toHaveTextContent("Votre demande est en cours de vérification.");
    expect(managementLink()).toBeNull();
    expect(receiptQuery).toHaveBeenCalledTimes(3);
  });

  it("preserves current management after withdrawing the transferee’s historic claim", async () => {
    const place = { id: placeId, name: "Commerce transféré de recette", city: "Montréal", claimable: false };
    const manageSelector = `a[href="/compte?onglet=commerces&fiche=${placeId}&mode=gestion"]`;
    const withdrawalPath = `${resource}/claim/withdrawals/${claimId}${account}`;
    let withdrawn = false;
    let manages = true;
    const query = vi.fn(async () => ({ rows: [{
      status: withdrawn ? "rejected" : "pending", management_available: manages, claim_id: claimId, withdrawn,
    }] }));
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (url === api + "me") return Response.json(viewer);
      if (url === placePath) return Response.json(place);
      if (url === claimPath) return Response.json(await readClaim({ query }, placeId, {
        includeWithdrawal: true, canWithdraw: true,
      }));
      if (url === withdrawalPath) {
        expect(options.method).toBe("POST");
        expect(JSON.parse(String(options.body))).toEqual({ confirmed: true });
        withdrawn = true;
        return Response.json({ account: viewer.id, placeId, claimId, status: "withdrawn" });
      }
      throw new Error("Unexpected claim request");
    });
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(host.querySelector(manageSelector)).toBeInTheDocument());
    await act(async () => button("Retirer ma demande")!.click());
    await act(async () => button("Confirmer le retrait")!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Votre demande de gestion a été retirée."));
    await vi.waitFor(() => expect(host.querySelector(manageSelector)).toHaveTextContent("Gérer cette fiche"));
    expect(host).not.toHaveTextContent("Cette fiche n’accepte pas de nouvelle demande de gestion.");
    expect(button("Retirer ma demande")).toBeUndefined();
    expect(request.mock.calls.filter(([url]) => url === withdrawalPath)).toHaveLength(1);

    manages = false;
    await act(async () => { await cache.invalidateQueries({ queryKey: ["qmaps-own-claim", viewer.id, placeId] }); });
    await vi.waitFor(() => expect(host.querySelector(manageSelector)).toBeNull());
    expect(host).toHaveTextContent("Votre demande de gestion a été retirée.");
  });

  it("links an existing manager without a claim directly to the managed listing", async () => {
    const place = { id: placeId, name: "Commerce de recette créé par son titulaire", city: "Montréal", claimable: false };
    const manageSelector = `a[href="/compte?onglet=commerces&fiche=${placeId}&mode=gestion"]`;
    const query = vi.fn(async () => ({ rows: [{ status: "none", management_available: true }] }));
    const request = vi.fn(async (url: string, options: RequestInit) => {
      expect(options.method).toBe("GET");
      if (url === api + "me") return Response.json(viewer);
      if (url === placePath) return Response.json(place);
      if (url === claimPath) return Response.json(await readClaim({ query }, placeId));
      throw new Error("Unexpected claim request");
    });
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(host.querySelector(manageSelector)).toHaveTextContent("Gérer cette fiche"));
    expect(request.mock.calls.filter(([url]) => url === placePath)).toHaveLength(1);
    expect(host).not.toHaveTextContent("Cette fiche ne peut pas faire l’objet d’une demande de gestion.");
  });

  it("keeps the intent on the QMAPS login page, with no private request before login", async () => {
    const request = vi.fn(async () => Response.json({ error: "Connexion requise" }, { status: 401 }));
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(host).toHaveTextContent("Connectez-vous ou créez un compte QMAPS pour demander la gestion"));
    expect(host).toHaveTextContent("Identifiant");
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith(api + "me", expect.objectContaining({ method: "GET" }));
    expect(host.querySelector('a[href="/auth"]')).toBeNull();
  });

  it.each(["à l’ouverture", "après un refus"] as const)(
    "permet de relire la session de la revendication quand le GET ne répond plus %s",
    async when => {
      vi.useFakeTimers();
      const afterRefusal = when === "après un refus";
      const accountRoute = api + "me";
      let accountReads = 0;
      let refusal = false;
      let heldSignal: AbortSignal | null | undefined;
      let releaseHeld: ((response: Response) => void) | undefined;
      const request = vi.fn(async (url: string, options: RequestInit) => {
        expect(options.method).toBe("GET");
        if (url === accountRoute) {
          if (++accountReads === (afterRefusal ? 2 : 1)) {
            heldSignal = options.signal;
            return new Promise<Response>(resolve => { releaseHeld = resolve; });
          }
          return Response.json(viewer);
        }
        if (url === placePath) return Response.json({ id: placeId, name: "Restaurant Pilote", city: "Montréal" });
        if (url === claimPath) return refusal ? Response.json({ error: "Session modifiée" }, { status: 409 })
          : Response.json({ status: "pending" });
        throw new Error("Unexpected claim recovery GET");
      });
      vi.stubGlobal("fetch", request);
      await open();
      if (afterRefusal) {
        await vi.waitFor(() => expect(button("Actualiser le statut")).toBeEnabled());
        refusal = true;
        await act(async () => button("Actualiser le statut")!.click());
        await vi.waitFor(() => expect(button("Vérifier ma connexion")).toBeEnabled());
        await act(async () => button("Vérifier ma connexion")!.click());
      }
      const beforeRetry = request.mock.calls.map(([url]) => url);
      expect(beforeRetry).toEqual(afterRefusal
        ? [accountRoute, placePath, claimPath, claimPath, accountRoute]
        : [accountRoute]);
      await act(async () => vi.advanceTimersByTimeAsync(8_100));
      expect(heldSignal?.aborted).toBe(true);
      expect(host).toHaveTextContent("Délai de réponse dépassé.");
      expect(button("Réessayer")).toBeEnabled();
      expect(request.mock.calls.map(([url]) => url)).toEqual(beforeRetry);

      refusal = false;
      await act(async () => button("Réessayer")!.click());
      await vi.waitFor(() => expect(host).toHaveTextContent("Votre demande est en cours de vérification."));
      await act(async () => releaseHeld?.(Response.json({ ...viewer, id: claimId, handle: "compte-tardif" })));
      expect(host).toHaveTextContent("Votre demande est en cours de vérification.");
      expect(host).not.toHaveTextContent("compte-tardif");
      const afterRetry = request.mock.calls.slice(beforeRetry.length).map(([url]) => url);
      expect(afterRetry[0]).toBe(accountRoute);
      expect(afterRetry.slice(1).sort()).toEqual([placePath, claimPath].sort());
    },
  );

  it("relit la fiche exacte quand la lecture initiale du lien de revendication reste suspendue", async () => {
    vi.useFakeTimers();
    let detailReads = 0;
    let stalledSignal: AbortSignal | null | undefined;
    const request = vi.fn(async (url: string, options: RequestInit) => {
      expect(options.method).toBe("GET");
      if (url === api + "me") return Response.json(viewer);
      if (url === placePath && detailReads++ === 0) {
        stalledSignal = options.signal;
        return new Promise<Response>(() => {});
      }
      if (url === placePath) return Response.json({ id: placeId, name: "Restaurant Pilote", city: "Montréal", claimable: true });
      if (url === claimPath) return Response.json({ status: "none" });
      throw new Error("Unexpected claim request");
    });
    vi.stubGlobal("fetch", request);
    await open();
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(button("Réessayer")).toBeEnabled();
    expect(stalledSignal?.aborted).toBe(true);
    expect(request.mock.calls.map(([url]) => url)).toEqual([api + "me", placePath]);
    await act(async () => button("Réessayer")!.click());
    await vi.waitFor(() => expect(button("Envoyer la demande")).toBeEnabled());
    expect(host).toHaveTextContent("Gestion de la fiche · Restaurant Pilote");
    expect(request.mock.calls.map(([url]) => url)).toEqual([api + "me", placePath, placePath, claimPath, placePath]);
  });

  it.each([
    { id: claimId, name: "Autre fiche de recette" },
    { id: placeId, name: " " },
  ])("attend la fiche exacte et nommée sans lire un autre statut ($id)", async unrelated => {
    let detailReads = 0;
    const request = vi.fn(async (url: string, options: RequestInit) => {
      expect(options.method).toBe("GET");
      if (url === api + "me") return Response.json(viewer);
      if (url === placePath) return Response.json({
        ...(++detailReads === 1 ? unrelated : { id: placeId, name: "Restaurant Pilote" }),
        city: "Montréal", claimable: true,
      });
      if (url === claimPath || url === api + "places/" + claimId + "/claim" + account)
        return Response.json({ status: "none" });
      throw new Error("Unexpected claim request");
    });
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de vérifier la fiche à revendiquer."));
    expect(host).not.toHaveTextContent("Autre fiche de recette");
    expect(host.querySelector("#claim-email")).toBeNull();
    expect(request.mock.calls.map(([url]) => url)).toEqual([api + "me", placePath]);
    expect(button("Réessayer")).toBeEnabled();

    await act(async () => button("Réessayer")!.click());
    await vi.waitFor(() => expect(host.querySelector("#claim-email")).not.toBeNull());
    expect(host).toHaveTextContent("Gestion de la fiche · Restaurant Pilote");
    expect(request.mock.calls.map(([url]) => url)).toEqual([api + "me", placePath, placePath, claimPath, placePath]);
  });

  it("rechecks an expired session and returns from native login to the same pending claim", async () => {
    let signedIn = true;
    const nativeLogin = api + "accounts/login";
    const credentials = { handle: viewer.handle, password: "mot-de-passe-synthétique" };
    const expired = () => Response.json({ error: "Connexion requise" }, { status: 401 });
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (url === api + "me" && options.method === "GET") return signedIn ? Response.json(viewer) : expired();
      if (url === placePath && options.method === "GET") return Response.json({
        id: placeId, name: "Restaurant Pilote", city: "Montréal", claimable: true,
      });
      if (url === claimPath && options.method === "GET") return signedIn ? Response.json({ status: "pending" }) : expired();
      if (url === nativeLogin && options.method === "POST") {
        expect(JSON.parse(String(options.body))).toEqual(credentials);
        signedIn = true;
        return new Response(null, { status: 204 });
      }
      throw new Error("Unexpected expired-session claim request");
    });
    const calls = (path: string) => request.mock.calls.filter(([url]) => url === path).length;
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(button("Actualiser le statut")).toBeEnabled());

    signedIn = false;
    await act(async () => button("Actualiser le statut")!.click());
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Connexion requise"));
    expect(button("Vérifier ma connexion")).toBeEnabled();
    expect(button("Réessayer")).toBeUndefined();
    expect(calls(claimPath)).toBe(2);
    expect(calls(api + "me")).toBe(1);
    expect(calls(nativeLogin)).toBe(0);

    await act(async () => button("Vérifier ma connexion")!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Connectez-vous ou créez un compte QMAPS pour demander la gestion de cette fiche."));
    expect(host).toHaveTextContent("Connexion par identifiant");
    expect(calls(claimPath)).toBe(2);
    expect(calls(api + "me")).toBe(2);
    expect(calls(nativeLogin)).toBe(0);
    expect(host.querySelector('a[href="/auth"]')).toBeNull();

    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      for (const [id, value] of [["q-handle", credentials.handle], ["q-pass", credentials.password]]) {
        const input = host.querySelector<HTMLInputElement>("#" + id)!;
        setValue.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }
    });
    await act(async () => button("Se connecter")!.click());
    await vi.waitFor(() => expect(button("Actualiser le statut")).toBeEnabled());
    expect(host).toHaveTextContent("Gestion de la fiche · Restaurant Pilote");
    expect(calls(api + "me")).toBe(3);
    expect(calls(claimPath)).toBe(3);
    expect(request.mock.calls.filter(([, options]) => options.method !== "GET").map(([url]) => url)).toEqual([nativeLogin]);
  });

  it("verifies the session when the linked claim's initial listing read expires", async () => {
    let signedIn = true;
    const request = vi.fn(async (url: string, options: RequestInit) => {
      expect(options.method).toBe("GET");
      if (url === api + "me") return signedIn ? Response.json(viewer)
        : Response.json({ error: "Connexion requise" }, { status: 401 });
      if (url === placePath) {
        signedIn = false;
        return Response.json({ error: "Session expirée" }, { status: 401 });
      }
      throw new Error("No private claim read before the listing is verified");
    });
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(button("Vérifier ma connexion")).toBeEnabled());
    expect(button("Réessayer")).toBeUndefined();
    await act(async () => button("Vérifier ma connexion")!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Connectez-vous ou créez un compte QMAPS pour demander la gestion"));
    expect(request.mock.calls.map(([url]) => url)).toEqual([api + "me", placePath, api + "me"]);
  });

  it.each([false, true])("reprend le brouillon après un refus de session sans l’exposer à un autre compte (%s)", async otherAccount => {
    const nextViewer = otherAccount ? { ...viewer, id: claimId, handle: "autre-compte" } : viewer;
    const nativeLogin = api + "accounts/login";
    let connected = true;
    let activeViewer = viewer;
    const submissions: { requestId: string }[] = [];
    const expired = () => Response.json({ error: "Connexion requise" }, { status: 401 });
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (url === api + "me" && options.method === "GET") return connected ? Response.json(activeViewer) : expired();
      if (url === resource + "?account=" + activeViewer.id && options.method === "GET") return Response.json({
        id: placeId, name: "Restaurant Pilote", city: "Montréal", claimable: true,
      });
      if (url === resource + "/claim?account=" + activeViewer.id && options.method === "GET")
        return Response.json({ status: submissions.length > 1 ? "pending" : "none" });
      if (url === claimPath && options.method === "POST") {
        const payload = JSON.parse(String(options.body));
        expect(payload).toEqual(keyedClaim);
        submissions.push(payload);
        if (submissions.length === 1) {
          connected = false;
          return expired();
        }
        return Response.json({ status: "pending", requestId: payload.requestId });
      }
      if (url === nativeLogin && options.method === "POST") {
        connected = true;
        activeViewer = nextViewer;
        return new Response(null, { status: 204 });
      }
      throw new Error("Unexpected claim reconnect request");
    });
    const field = (id: string) => host.querySelector<HTMLInputElement | HTMLTextAreaElement>("#" + id);
    const input = async (id: string, value: string) => act(async () => {
      const node = field(id)!;
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node), "value")!.set!.call(node, value);
      node.dispatchEvent(new Event("input", { bubbles: true }));
    });
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(button("Envoyer la demande")).toBeEnabled());
    await input("claim-contact-name", claimContact.contactName);
    await input("claim-email", claimContact.email);
    await input("claim-message", claimContact.message);
    await act(async () => button("Envoyer la demande")!.click());
    await vi.waitFor(() => expect(button("Vérifier ma connexion")).toBeEnabled());
    expect(button("Envoyer la demande")).toBeUndefined();
    expect(field("claim-email")).toBeNull();
    expect(submissions).toHaveLength(1);

    await act(async () => button("Vérifier ma connexion")!.click());
    await vi.waitFor(() => expect(field("q-handle")).not.toBeNull());
    expect(host).not.toHaveTextContent(claimContact.message);
    expect(field("claim-email")).toBeNull();
    await input("q-handle", nextViewer.handle);
    await input("q-pass", "mot-de-passe-synthétique");
    await act(async () => button("Se connecter")!.click());
    await vi.waitFor(() => expect(button("Envoyer la demande")).toBeEnabled());
    expect(button("Vérifier ma connexion")).toBeUndefined();
    expect(submissions).toHaveLength(1);
    expect(field("claim-contact-name")).toHaveValue(otherAccount ? "" : claimContact.contactName);
    expect(field("claim-email")).toHaveValue(otherAccount ? "" : claimContact.email);
    expect(field("claim-message")).toHaveValue(otherAccount ? "" : claimContact.message);
    expect(request.mock.calls.filter(([url, options]) => url.includes("/claim?") && options.method === "GET").map(([url]) => url))
      .toEqual([claimPath, resource + "/claim?account=" + nextViewer.id]);
    if (!otherAccount) {
      await act(async () => button("Envoyer la demande")!.click());
      await vi.waitFor(() => expect(host).toHaveTextContent("Votre demande est en cours de vérification."));
      expect(submissions).toHaveLength(2);
      expect(submissions[1].requestId).toBe(submissions[0].requestId);
    }
  });

  it("submits only the private pending request, then opens that exact owned editor after approval", async () => {
    let status = "none";
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (url === api + "me") return Response.json(viewer);
      if (url === placePath) return Response.json({ id: placeId, name: "Restaurant Pilote", city: "Montréal", claimable: true });
      if (url === claimPath && options.method === "GET")
        return Response.json(status === "approved" ? { status, managementAvailable: true } : { status });
      if (url === claimPath && options.method === "POST") {
        expect(JSON.parse(String(options.body))).toEqual(keyedClaim);
        status = "pending";
        return Response.json({ status }, { status: 201 });
      }
      if (url.split("?")[0] === api + "me/publication-terms") return Response.json({ version: "qa", accepted: true });
      if (url === api + "me/places" + account) return Response.json([
        { id: claimId, name: "Autre commerce déjà détenu", city: "Laval" },
        { id: placeId, name: "Restaurant Pilote", city: "Montréal" },
      ]);
      if (url === resource + "/profile" + account) return Response.json({
        id: placeId, name: "Restaurant Pilote", description: "Une fiche récemment attribuée",
      });
      if (url === resource + "/guest-settings") return Response.json({ waitlist: false });
      if (url === resource + "/posts" || url === resource + "/photos" || url === resource + "/reviews") return Response.json([]);

      throw new Error("Unexpected claim route");
    });
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(button("Envoyer la demande")).toBeEnabled());
    expect(host).toHaveTextContent("N’indiquez aucun mot de passe, code de récupération ou document d’identité");
    for (const [name, value] of Object.entries(claimContact))
      host.querySelector<HTMLInputElement>(`[name="${name}"]`)!.value = ` ${value} `;
    await act(async () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await vi.waitFor(() => expect(host).toHaveTextContent("Votre demande est en cours de vérification"));
    expect(host.textContent).not.toContain(claimContact.email);
    expect(host.querySelector('a[href*="onglet=commerces"]')).toBeNull();
    expect(request.mock.calls.filter(([, options]) => options.method === "POST").map(([url]) => url)).toEqual([claimPath]);
    status = "approved";
    await act(async () => button("Actualiser le statut")!.click());
    const editUrl = `/compte?onglet=commerces&fiche=${placeId}&mode=gestion`;
    await vi.waitFor(() => expect(host.querySelector(`a[href="${editUrl}"]`)).toHaveTextContent("Gérer cette fiche"));
    expect(host).toHaveTextContent("Votre demande a été approuvée");
    await act(async () => host.querySelector<HTMLAnchorElement>(`a[href="${editUrl}"]`)!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Modifier ma fiche"));
    expect(host.querySelector<HTMLInputElement>("#owned-profile-name")?.value).toBe("Restaurant Pilote");
    expect(host.textContent).not.toContain("Autre commerce déjà détenu");
    expect(host.querySelector('nav[aria-label="Espace QMAPS"] [aria-pressed="true"]')?.textContent).toBe("Mon commerce");
    expect(request.mock.calls.filter(([url]) => url.includes("/profile")).map(([url]) => url)).toEqual([
      resource + "/profile" + account,
    ]);
  });

  function claimForm() {
    const form = host.querySelector("form")!;
    for (const [name, value] of Object.entries(claimContact))
      form.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[name="${name}"]`)!.value = value;
    return () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  }

  function claimRequests(handle: (method: string, options: RequestInit) => Response | Promise<Response>) {
    return vi.fn(async (url: string, options: RequestInit) => {
      if (url === api + "me") return Response.json(viewer);
      if (url === placePath) return Response.json({ id: placeId, name: "Restaurant Pilote", city: "Montréal", claimable: true });
      if (url === claimPath) return handle(String(options.method), options);
      throw new Error("Unexpected claim route");
    });
  }

  it("counts claim limits like the API without cutting short Unicode text", async () => {
    const posts: unknown[] = [];
    const request = claimRequests((method, options) => {
      if (method === "GET") return Response.json({ status: "none" });
      posts.push(JSON.parse(String(options.body)));
      return Response.json({ status: "pending" });
    });
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(button("Envoyer la demande")).toBeEnabled());
    const form = host.querySelector("form")!;
    const enter = (field: HTMLInputElement | HTMLTextAreaElement, value: string) => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    };
    await act(async () => {
      enter(form.querySelector<HTMLInputElement>("#claim-contact-name")!, claimContact.contactName);
      enter(form.querySelector<HTMLInputElement>("#claim-email")!, claimContact.email);
    });
    const message = form.querySelector<HTMLTextAreaElement>("#claim-message")!;
    for (const invalid of ["👍".repeat(6), "👍".repeat(1001)]) {
      await act(async () => enter(message, invalid));
      await act(async () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
      await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("de 12 à 1 000 caractères"));
      expect(posts).toHaveLength(0);
    }
    const valid = "👍".repeat(1000);
    expect(message.maxLength).toBeGreaterThanOrEqual(valid.length);
    await act(async () => enter(message, valid));
    await act(async () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await vi.waitFor(() => expect(host).toHaveTextContent("Votre demande est en cours de vérification"));
    expect(posts).toEqual([{ ...keyedClaim, message: valid }]);
  });

  const managementUrl = `/compte?onglet=commerces&fiche=${placeId}&mode=gestion`;
  const ownedCatalogue = api + "me/places" + account;
  const lostAccess = "Ce compte ne gère plus cette fiche.";
  const unknownAccess = "Impossible de vérifier l’accès à la gestion.";
  const oldApproval = { status: "approved" };
  const anotherOwned = { id: claimId, name: "Autre commerce détenu", city: "Laval" };
  const thisOwned = { id: placeId, name: "Restaurant Pilote", city: "Montréal" };

  it("reprend le catalogue du compte après une lecture suspendue et refuse une fiche absente", async () => {
    vi.useFakeTimers();
    let catalogueReads = 0;
    let stalledSignal: AbortSignal | null | undefined;
    const terms = api + "me/publication-terms" + account;
    const request = vi.fn(async (url: string, options: RequestInit) => {
      expect(options.method).toBe("GET");
      if (url === api + "me") return Response.json(viewer);
      if (url === terms) return Response.json({ version: "recette", accepted: true });
      if (url === ownedCatalogue && catalogueReads++ === 0) {
        stalledSignal = options.signal;
        return new Promise<Response>(() => {});
      }
      if (url === ownedCatalogue) return Response.json([anotherOwned]);
      throw new Error("Unexpected management request");
    });
    vi.stubGlobal("fetch", request);
    await open(managementUrl);
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(button("Réessayer")).toBeEnabled();
    expect(stalledSignal?.aborted).toBe(true);
    await act(async () => button("Réessayer")!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Cette fiche ne fait pas partie des commerces que vous pouvez gérer."));
    expect(host).not.toHaveTextContent("Modifier ma fiche");
    expect(request.mock.calls.map(([url]) => url)).toEqual([api + "me", terms, ownedCatalogue, ownedCatalogue]);
  });

  function closedListingClaim(receipt: unknown, catalogue?: () => Response | Promise<Response>) {
    const request = vi.fn(async (url: string, options: RequestInit) => {
      expect(options.method).toBe("GET");
      if (url === api + "me") return Response.json(viewer);
      if (url === placePath) return Response.json({ ...thisOwned, claimable: false });
      if (url === claimPath) return Response.json(receipt);
      if (url === ownedCatalogue && catalogue) return catalogue();
      throw new Error("Unexpected claim route: " + url);
    });
    vi.stubGlobal("fetch", request);
    return request;
  }

  const historicalClaim = { status: "rejected", reason: "superseded" };
  const historicalMessage = "Votre demande a été close lors d’une attribution précédente.";
  const assignedElsewhere = "La fiche a été attribuée à une autre personne.";
  const manageLink = () => host.querySelector(`a[href="${managementUrl}"]`);
  it("masque le raccourci hors annuaire et garde le retrait disponible après transfert", async () => {
    let listed = true;
    const request = closedListingClaim({ status: "pending", claimId }, () => Response.json([
      { ...anotherOwned, claim_history_visible: !listed },
      { ...thisOwned, claim_history_visible: listed },
    ]));
    await open();
    await vi.waitFor(() => expect(manageLink()).toHaveTextContent("Gérer cette fiche"));
    listed = false;
    await act(async () => button("Actualiser le statut")!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Cette fiche n’est pas accessible dans l’annuaire."));
    expect(button("Retirer ma demande")).toBeEnabled();
    expect(manageLink()).toBeNull();
    expect(host).not.toHaveTextContent(thisOwned.name);
    expect(host).not.toHaveTextContent("Retour à la fiche");
    expect(host).toHaveTextContent("Votre demande est en cours de vérification.");
    listed = true;
    await act(async () => button("Actualiser le statut")!.click());
    await vi.waitFor(() => expect(manageLink()).toHaveTextContent("Gérer cette fiche"));
    expect(host).toHaveTextContent(thisOwned.name);
    expect(request.mock.calls.filter(([url]) => url === ownedCatalogue)).toHaveLength(3);
    expect(request.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
  });

  it("garde une fiche masquée si le catalogue échoue puis si la fiche en sort", async () => {
    let reads = 0;
    closedListingClaim({ status: "pending", claimId }, () => {
      if (++reads === 1) return Response.json([{ ...thisOwned, claim_history_visible: false }]);
      if (reads === 2) return new Response(null, { status: 503 });
      if (reads === 3) return Response.json([]);
      return Response.json([{ ...thisOwned, claim_history_visible: true }]);
    });
    await open();
    await vi.waitFor(() => expect(host).toHaveTextContent("Cette fiche n’est pas accessible dans l’annuaire."));
    for (const failed of [true, false]) {
      await act(async () => button("Actualiser le statut")!.click());
      await vi.waitFor(() => expect(host.textContent?.includes(unknownAccess)).toBe(failed));
      expect(button("Retirer ma demande")).toBeEnabled();
      expect(manageLink()).toBeNull();
      expect(host).not.toHaveTextContent(thisOwned.name);
      expect(host).not.toHaveTextContent("Retour à la fiche");
    }
    await act(async () => button("Actualiser le statut")!.click());
    await vi.waitFor(() => expect(manageLink()).toHaveTextContent("Gérer cette fiche"));
    expect(host).toHaveTextContent(thisOwned.name);
    expect(reads).toBe(4);
  });

  it.each([
    [oldApproval, "Votre demande a été approuvée."],
    [historicalClaim, historicalMessage],
    [{ status: "rejected", reason: "withdrawn" }, "Votre demande de gestion a été retirée."],
  ] as const)("conserve la décision privée hors annuaire sans déduire une perte de gestion (%s)", async (receipt, message) => {
    closedListingClaim(receipt, () => Response.json([{ ...thisOwned, claim_history_visible: false }]));
    await open();
    await vi.waitFor(() => expect(host).toHaveTextContent("Cette fiche n’est pas accessible dans l’annuaire."));
    expect(host).toHaveTextContent(message);
    expect(host).not.toHaveTextContent(thisOwned.name);
    expect(host).not.toHaveTextContent(lostAccess);
    expect(host).not.toHaveTextContent(assignedElsewhere);
    expect(manageLink()).toBeNull();
    expect(host.querySelector("form")).toBeNull();
  });

  it.each([
    [{ ...thisOwned, claim_history_visible: "false" }],
    [{ ...thisOwned, claim_history_visible: null }],
    [thisOwned, { ...thisOwned, claim_history_visible: false }],
  ].map(rows => ({ rows })))("refuse un catalogue ambigu et permet une relecture ($rows)", async ({ rows }) => {
    let valid = false;
    closedListingClaim({ status: "pending", claimId }, () => Response.json(valid ? [thisOwned] : rows));
    await open();
    await vi.waitFor(() => expect(host).toHaveTextContent(unknownAccess));
    expect(manageLink()).toBeNull();
    expect(button("Retirer ma demande")).toBeEnabled();
    valid = true;
    await act(async () => button("Actualiser le statut")!.click());
    await vi.waitFor(() => expect(manageLink()).toHaveTextContent("Gérer cette fiche"));
  });


  it.each([true, false])("vérifie le titulaire après transfert sur l’ancienne API (%s)", async found => {
    const request = closedListingClaim(historicalClaim, () => Response.json(found ? [anotherOwned, thisOwned] : [anotherOwned]));
    await open();
    await vi.waitFor(() => expect(host).toHaveTextContent(found ? historicalMessage : assignedElsewhere));
    if (found) {
      expect(manageLink()).toHaveTextContent("Gérer cette fiche");
      expect(host).not.toHaveTextContent(assignedElsewhere);
    } else expect(manageLink()).toBeNull();
    expect(host.querySelector("form")).toBeNull();
    expect(request.mock.calls.map(([url, options]) => [url, options.method])).toEqual([
      [api + "me", "GET"], [placePath, "GET"], [claimPath, "GET"], [placePath, "GET"], [ownedCatalogue, "GET"],
    ]);
  });

  it.each(["none", "rejected", "pending"])("retrouve la gestion après transfert malgré un ancien statut %s", async status => {
    const request = closedListingClaim({ status }, () => Response.json([thisOwned]));
    await open();
    await vi.waitFor(() => expect(manageLink()).toHaveTextContent("Gérer cette fiche"));
    if (status === "pending") expect(host).toHaveTextContent("Votre demande est en cours de vérification.");
    if (status === "rejected") expect(host).toHaveTextContent("Votre demande n’a pas été approuvée.");
    expect(host).not.toHaveTextContent("Cette fiche ne peut pas faire l’objet");
    expect(host).not.toHaveTextContent("Cette fiche n’accepte pas de nouvelle demande");
    expect(host.querySelector("form")).toBeNull();
    expect(request.mock.calls.filter(([url]) => url === ownedCatalogue)).toHaveLength(1);
    expect(request.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
  });

  it.each([true, false])("respecte le droit explicite sur une demande retirable (%s)", async managementAvailable => {
    const request = closedListingClaim({ status: "pending", claimId, managementAvailable });
    await open();
    await vi.waitFor(() => expect(button("Retirer ma demande")).toBeEnabled());
    expect(Boolean(manageLink())).toBe(managementAvailable);
    expect(request.mock.calls.some(([url]) => url === ownedCatalogue)).toBe(false);
  });

  it.each(["masquée", "introuvable"])("retire le nom si la fiche sort de l’annuaire au second transfert (%s)", async variant => {
    let owner = true;
    const request = vi.fn(async (url: string, options: RequestInit) => {
      expect(options.method).toBe("GET");
      if (url === api + "me") return Response.json(viewer);
      if (url === placePath) {
        if (!owner && variant === "introuvable") return Response.json({ error: "Fiche introuvable" }, { status: 404 });
        return Response.json({ ...thisOwned, claimable: false, operating_status: owner ? "open" : null });
      }
      if (url === claimPath) return Response.json({ status: "pending", claimId });
      if (url === ownedCatalogue) return Response.json(owner ? [thisOwned] : []);
      throw new Error("Lecture inattendue");
    });
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(manageLink()).toHaveTextContent("Gérer cette fiche"));
    owner = false;
    await act(async () => button("Actualiser le statut")!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Cette fiche n’est pas accessible dans l’annuaire."));
    expect(host).not.toHaveTextContent(thisOwned.name);
    expect(host).not.toHaveTextContent("Retour à la fiche");
    expect(manageLink()).toBeNull();
    expect(button("Retirer ma demande")).toBeEnabled();
    expect(request.mock.calls.filter(([url]) => url === placePath)).toHaveLength(2);
    expect(request.mock.calls.filter(([url]) => url === ownedCatalogue)).toHaveLength(1);
    expect(request.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
  });

  it("distingue la gestion de la référence de retrait lors de deux transferts successifs", async () => {
    let owner = true;
    const request = closedListingClaim({ status: "pending", claimId }, () =>
      Response.json(owner ? [anotherOwned, thisOwned] : [anotherOwned]));
    await open();
    await vi.waitFor(() => expect(manageLink()).toHaveTextContent("Gérer cette fiche"));
    expect(button("Retirer ma demande")).toBeEnabled();
    owner = false;
    await act(async () => button("Actualiser le statut")!.click());
    await vi.waitFor(() => {
      expect(button("Retirer ma demande")).toBeEnabled();
      expect(manageLink()).toBeNull();
    });
    expect(request.mock.calls.map(([url]) => url)).toEqual([
      api + "me", placePath, claimPath, ownedCatalogue, claimPath, placePath, ownedCatalogue,
    ]);
    expect(request.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
  });

  it("conserve le retrait si le catalogue est indisponible puis retrouve la gestion sans écriture", async () => {
    let ready = false;
    const request = closedListingClaim({ status: "pending", claimId }, () =>
      ready ? Response.json([thisOwned]) : Response.json({ error: "Indisponible" }, { status: 503 }));
    await open();
    await vi.waitFor(() => expect(host).toHaveTextContent(unknownAccess));
    expect(button("Retirer ma demande")).toBeEnabled();
    expect(manageLink()).toBeNull();
    ready = true;
    await act(async () => button("Actualiser le statut")!.click());
    await vi.waitFor(() => expect(manageLink()).toHaveTextContent("Gérer cette fiche"));
    expect(button("Retirer ma demande")).toBeEnabled();
    expect(host).not.toHaveTextContent(unknownAccess);
    expect(request.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
  });

  it.each([401, 409])("masque le retrait et la gestion si le catalogue refuse la session (%s)", async status => {
    const request = closedListingClaim({ status: "pending", claimId }, () =>
      Response.json({ error: status === 401 ? "Connexion requise" : "Session modifiée" }, { status }));
    await open();
    await vi.waitFor(() => expect(button("Vérifier ma connexion")).toBeEnabled());
    expect(manageLink()).toBeNull();
    expect(button("Retirer ma demande")).toBeUndefined();
    expect(request.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
  });

  it.each([true, false])("respecte le droit explicite sur une attribution précédente (%s)", async managementAvailable => {
    const request = closedListingClaim({ ...historicalClaim, managementAvailable }, () => Response.json([thisOwned]));
    await open();
    await vi.waitFor(() => expect(host).toHaveTextContent(managementAvailable ? historicalMessage : assignedElsewhere));
    expect(Boolean(manageLink())).toBe(managementAvailable);
    expect(request.mock.calls.some(([url]) => url === ownedCatalogue)).toBe(false);
  });

  it.each(["503", "malformé"])("revérifie la gestion après transfert sans renvoyer la demande (%s)", async failure => {
    let ready = false;
    const request = closedListingClaim(historicalClaim, () => ready ? Response.json([thisOwned])
      : failure === "503" ? Response.json({ error: "Indisponible" }, { status: 503 })
        : Response.json([thisOwned, null]));
    await open();
    await vi.waitFor(() => expect(button("Vérifier l’accès")).toBeEnabled());
    expect(host).toHaveTextContent(unknownAccess);
    expect(host).not.toHaveTextContent(assignedElsewhere);
    expect(manageLink()).toBeNull();
    expect(host.querySelector("form")).toBeNull();
    ready = true;
    await act(async () => button("Vérifier l’accès")!.click());
    await vi.waitFor(() => expect(manageLink()).toHaveTextContent("Gérer cette fiche"));
    expect(request.mock.calls.filter(([url]) => url === ownedCatalogue)).toHaveLength(2);
    expect(request.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
  });

  it.each([401, 409])("retire le lien pendant la relecture et si la session du catalogue change (%s)", async status => {
    let complete!: (response: Response) => void;
    const stalled = new Promise<Response>(resolve => { complete = resolve; });
    let calls = 0;
    const request = closedListingClaim(historicalClaim, () => ++calls === 1 ? Response.json([thisOwned]) : stalled);
    await open();
    await vi.waitFor(() => expect(manageLink()).toHaveTextContent("Gérer cette fiche"));
    await act(async () => { void cache.refetchQueries({ queryKey: ["qmaps-own-claim", viewer.id, placeId], exact: true }); });
    await vi.waitFor(() => {
      expect(calls).toBe(2);
      expect(manageLink()).toBeNull();
    });
    expect(host).not.toHaveTextContent(assignedElsewhere);
    await act(async () => complete(Response.json({ error: status === 401 ? "Connexion requise" : "Session modifiée" }, { status })));
    await vi.waitFor(() => expect(button("Vérifier ma connexion")).toBeEnabled());
    expect(manageLink()).toBeNull();
    expect(host.querySelector("form")).toBeNull();
    expect(request.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
  });

  it.each([true, false])("affiche l’accès actuel confirmé, sans relire le catalogue (%s)", async managementAvailable => {
    const request = closedListingClaim({ ...oldApproval, managementAvailable });
    await open();
    if (managementAvailable) {
      await vi.waitFor(() => expect(host.querySelector(`a[href="${managementUrl}"]`)).toHaveTextContent("Gérer cette fiche"));
      expect(host).not.toHaveTextContent(lostAccess);
    } else {
      await vi.waitFor(() => expect(host).toHaveTextContent(lostAccess));
      expect(host.querySelector(`a[href="${managementUrl}"]`)).toBeNull();
    }
    expect(host).toHaveTextContent("Votre demande a été approuvée.");
    expect(host.querySelector("form")).toBeNull();
    expect(button("Vérifier l’accès")).not.toBeDefined();
    expect(request.mock.calls.map(([url, options]) => [url, options.method])).toEqual([
      [api + "me", "GET"], [placePath, "GET"], [claimPath, "GET"],
    ]);
  });

  it.each([true, false])("l’ancienne réponse approuvée exige la même fiche dans le catalogue du compte (%s)", async found => {
    const request = closedListingClaim(oldApproval, () => Response.json(found ? [anotherOwned, thisOwned] : [anotherOwned]));
    await open();
    if (found) {
      await vi.waitFor(() => expect(host.querySelector(`a[href="${managementUrl}"]`)).toHaveTextContent("Gérer cette fiche"));
      expect(host).not.toHaveTextContent(lostAccess);
    } else {
      await vi.waitFor(() => expect(host).toHaveTextContent(lostAccess));
      expect(host.querySelector(`a[href="${managementUrl}"]`)).toBeNull();
    }
    expect(host).toHaveTextContent("Votre demande a été approuvée.");
    expect(host.querySelector("form")).toBeNull();
    expect(request.mock.calls.map(([url, options]) => [url, options.method])).toEqual([
      [api + "me", "GET"], [placePath, "GET"], [claimPath, "GET"], [ownedCatalogue, "GET"],
    ]);
  });

  it.each(["503", "catalogue malformé"])("propose une reprise en lecture seule si l’ancienne vérification est indisponible (%s)", async failure => {
    let ready = false;
    const request = closedListingClaim(oldApproval, () => ready ? Response.json([thisOwned])
      : failure === "503" ? Response.json({ error: "Catalogue indisponible" }, { status: 503 })
        : Response.json({ places: [thisOwned] }));
    await open();
    await vi.waitFor(() => expect(host).toHaveTextContent(unknownAccess));
    expect(host).toHaveTextContent("Votre demande a été approuvée.");
    expect(host.querySelector(`a[href="${managementUrl}"]`)).toBeNull();
    expect(host.querySelector("form")).toBeNull();
    const before = request.mock.calls.length;
    ready = true;
    expect(button("Vérifier l’accès")).toBeEnabled();
    await act(async () => button("Vérifier l’accès")!.click());
    await vi.waitFor(() => expect(host.querySelector(`a[href="${managementUrl}"]`)).toHaveTextContent("Gérer cette fiche"));
    expect(host).not.toHaveTextContent(unknownAccess);
    expect(request.mock.calls.slice(before).every(([url, options]) =>
      options.method === "GET" && (url === claimPath || url === ownedCatalogue))).toBe(true);
    expect(request.mock.calls.filter(([url, options]) => url === ownedCatalogue && options.method === "GET")).toHaveLength(2);
  });

  it("ignores a second submit before React can disable the form", async () => {
    let complete!: (response: Response) => void;
    const reply = new Promise<Response>(resolve => { complete = resolve; });
    const request = claimRequests(method => method === "POST" ? reply : Response.json({ status: "none" }));
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(button("Envoyer la demande")).toBeEnabled());
    const submit = claimForm();
    await act(async () => { submit(); submit(); });
    const posts = request.mock.calls.filter(([url, options]) => url === claimPath && options.method === "POST");
    await act(async () => complete(Response.json({ status: "pending" }, { status: 201 })));
    expect(posts).toHaveLength(1);
    await vi.waitFor(() => expect(host).toHaveTextContent("Votre demande est en cours de vérification"));
  });

  it.each(["network", "unconfirmed reply", "HTTP 408"])("recovers a submitted claim after %s without submitting again", async mode => {
    let sent = false;
    const request = claimRequests(method => {
      if (method === "GET") return Response.json({ status: sent ? "pending" : "none" });
      sent = true;
      if (mode === "network") return Promise.reject(new TypeError("Failed to fetch"));
      if (mode === "HTTP 408") return Response.json({ error: "Réponse hors délai" }, { status: 408 });
      return Response.json({ status: "unknown" }, { status: 201 });
    });
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(button("Envoyer la demande")).toBeEnabled());
    const submit = claimForm();
    await act(async () => submit());
    await vi.waitFor(() => expect(host).toHaveTextContent("Votre demande est en cours de vérification"));
    expect(host.querySelector("form")).toBeNull();
    expect(host.querySelector('a[href*="onglet=commerces"]')).toBeNull();
    expect(request.mock.calls.filter(([url]) => url === claimPath).map(([, options]) => options.method)).toEqual([
      "GET", "POST", "GET",
    ]);
  });

  it.each(["submission", "status"])("recovers from a stalled claim %s without resending the claim", async stalled => {
    const posts: string[] = [];
    const receipts: string[] = [];
    let statusReads = 0;
    let stalledSignal: AbortSignal | null | undefined;
    const never = new Promise<Response>(() => {});
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (url === api + "me") return Response.json(viewer);
      if (url === placePath) return Response.json({ id: placeId, name: "Restaurant Pilote", city: "Montréal", claimable: true });
      if (url === claimPath && options.method === "POST") {
        posts.push(JSON.parse(String(options.body)).requestId);
        if (stalled === "submission") {
          stalledSignal = options.signal;
          return never;
        }
        return Response.json({ status: "pending", requestId: posts[0] }, { status: 201 });
      }
      if (url === claimPath && options.method === "GET") {
        statusReads++;
        if (stalled === "status" && statusReads === 2) {
          stalledSignal = options.signal;
          return never;
        }
        return Response.json({ status: posts.length ? "pending" : "none" });
      }
      if (url.startsWith(resource + "/claim/receipt?") && options.method === "GET") {
        receipts.push(url);
        return Response.json({ status: "pending", requestId: posts[0] });
      }
      throw new Error("Unexpected claim request");
    });
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(button("Envoyer la demande")).toBeEnabled());
    vi.useFakeTimers();
    try {
      await act(async () => claimForm()());
      expect(request.mock.calls.filter(([, options]) => options.method === "POST")).toHaveLength(1);
      await act(async () => vi.advanceTimersByTimeAsync(8_000));
    } finally {
      vi.useRealTimers();
    }
    if (stalled === "status") {
      await vi.waitFor(() => expect(button("Réessayer")).toBeEnabled(), { timeout: 1500 });
      expect(host).toHaveTextContent("Le reçu QMAPS confirme que votre envoi a été enregistré.");
      await act(async () => button("Réessayer")!.click());
    }
    await vi.waitFor(() => expect(button("Actualiser le statut")).toBeEnabled(), { timeout: 1500 });
    expect(host).toHaveTextContent("Votre demande est en cours de vérification.");
    expect(stalledSignal?.aborted).toBe(true);
    expect(posts).toEqual([expect.stringMatching(requestUuid)]);
    expect(receipts).toEqual(stalled === "submission"
      ? [resource + "/claim/receipt" + account + "&requestId=" + posts[0]] : []);
  });

  it.each(["exact", "other", "legacy then exact", "exact with status unavailable"])("uses only the exact private receipt after a lost submission (%s)", async mode => {
    const posts: string[] = [];
    const reads: string[] = [];
    let receiptAvailable = mode !== "legacy then exact";
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (url === api + "me") return Response.json(viewer);
      if (url === placePath) return Response.json({ id: placeId, name: "Restaurant Pilote", city: "Montréal", claimable: true });
      if (url === claimPath && options.method === "POST") {
        posts.push(JSON.parse(String(options.body)).requestId);
        return Response.json({ error: "Réponse hors délai" }, { status: 408 });
      }
      if (url === claimPath && options.method === "GET") {
        if (posts.length && mode === "exact with status unavailable") return Response.json({ error: "Statut indisponible" }, { status: 503 });
        return Response.json({ status: posts.length ? "pending" : "none" });
      }
      if (url.startsWith(resource + "/claim/receipt?")) {
        expect(options.method).toBe("GET");
        expect(options.body).toBeUndefined();
        reads.push(url);
        if (!receiptAvailable) return Response.json({ error: "Introuvable" }, { status: 404 });
        return Response.json({ status: "pending", requestId: mode === "other" ? otherRequestId : posts[0] });
      }
      throw new Error("Unexpected claim receipt request");
    });
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(button("Envoyer la demande")).toBeEnabled());
    await act(async () => claimForm()());
    if (mode === "exact with status unavailable") {
      await vi.waitFor(() => expect(button("Réessayer")).toBeEnabled());
      expect(host).toHaveTextContent("Le reçu QMAPS confirme que votre envoi a été enregistré.");
      expect(host).toHaveTextContent("Statut indisponible");
    } else {
      await vi.waitFor(() => expect(button("Actualiser le statut")).toBeEnabled());
      expect(host).toHaveTextContent("Votre demande est en cours de vérification.");
    }
    const receiptUrl = resource + "/claim/receipt" + account + "&requestId=" + posts[0];
    expect(posts).toHaveLength(1);
    expect(reads).toEqual([receiptUrl]);
    const warning = "Ce nouvel envoi n’a pas pu être confirmé.";
    if (mode === "exact" || mode === "exact with status unavailable") expect(host).not.toHaveTextContent(warning);
    else expect(host).toHaveTextContent(warning);
    if (mode === "legacy then exact") {
      receiptAvailable = true;
      await act(async () => button("Actualiser le statut")!.click());
      await vi.waitFor(() => expect(host).not.toHaveTextContent(warning));
      expect(reads).toEqual([receiptUrl, receiptUrl]);
      expect(posts).toHaveLength(1);
    }
  });

  it.each(["pending", "rejected"] as const)("relit le reçu exact %s après la disparition de la fiche", async status => {
    const history = "/compte?onglet=revendications";
    let listed = true;
    const posts: string[] = [];
    const receiptReads: string[] = [];
    const timeout = () => Response.json({ error: "Réponse hors délai" }, { status: 408 });
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (url === api + "me") return Response.json({ ...viewer, claim_history_available: true });
      if (url === api + "me/claims" + account) return Response.json({
        items: [{ placeId, name: null, status: "pending", createdAt: "2026-12-02T12:43:12Z" }], nextAfter: null,
      });
      if (url === placePath) return listed
        ? Response.json({ id: placeId, name: "Restaurant Pilote", city: "Montréal", claimable: true })
        : Response.json({ error: "Fiche introuvable" }, { status: 404 });
      if (url === claimPath && options.method === "POST") {
        posts.push(JSON.parse(String(options.body)).requestId);
        return timeout();
      }
      if (url === claimPath) return Response.json({ status: posts.length ? "pending" : "none" });
      if (url.startsWith(resource + "/claim/receipt?")) {
        expect(options.method).toBe("GET");
        receiptReads.push(url);
        if (receiptReads.length < 3) return timeout();
        return Response.json({ status, requestId: posts[0], ...(status === "rejected" && { rejectionCode: "contact_unverified" }) });
      }
      throw new Error("Requête de recette inattendue");
    });
    vi.stubGlobal("fetch", request);
    const link = (href: string) => host.querySelector<HTMLAnchorElement>(`a[href="${href}"]`);
    const unconfirmed = "Ce nouvel envoi n’a pas pu être confirmé.";
    const aggregate = "Votre demande est en cours de vérification.";
    await open();
    await vi.waitFor(() => expect(button("Envoyer la demande")).toBeEnabled());
    await act(async () => claimForm()());
    await vi.waitFor(() => expect(host).toHaveTextContent(unconfirmed));
    expect(receiptReads).toHaveLength(1);

    listed = false;
    await act(async () => link(history)!.click());
    await vi.waitFor(() => expect(link(claimPage)).toHaveTextContent("Suivre cette demande"));
    await act(async () => link(claimPage)!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Cette fiche n’est pas accessible dans l’annuaire."));
    expect(host).toHaveTextContent(aggregate);
    expect(host).toHaveTextContent(unconfirmed);

    for (const number of [2, 3]) {
      await act(async () => button("Vérifier le reçu de mon envoi")!.click());
      expect(receiptReads).toHaveLength(number);
      expect(host).toHaveTextContent(aggregate);
      if (number === 2) expect(host).toHaveTextContent(unconfirmed);
    }
    expect(host).not.toHaveTextContent(unconfirmed);
    expect(host).toHaveTextContent(status === "pending"
      ? "Le reçu QMAPS confirme que votre envoi a été enregistré."
      : "Cette tentative n’a pas été approuvée. Votre saisie est conservée. Vérifiez vos coordonnées de contact");
    expect(host).not.toHaveTextContent(claimContact.email);
    expect(host.querySelector("form")).toBeNull();
    expect(posts).toHaveLength(1);
    expect(receiptReads).toEqual(Array(3).fill(resource + "/claim/receipt" + account + "&requestId=" + posts[0]));
  });

  it.each(["rejected", "rejected with code", "wrong account"])("keeps contact data after the scoped receipt reports %s", async result => {
    let submitted: string | undefined;
    let postCount = 0;
    let claimReads = 0;
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (url === api + "me") return Response.json(viewer);
      if (url === placePath) return Response.json({ id: placeId, name: "Restaurant Pilote", city: "Montréal", claimable: true });
      if (url === claimPath && options.method === "POST") {
        postCount++;
        submitted = JSON.parse(String(options.body)).requestId;
        return Response.json({ error: "Réponse hors délai" }, { status: 408 });
      }
      if (url === claimPath && options.method === "GET") {
        claimReads++;
        return Response.json({ status: submitted ? "rejected" : "none" });
      }
      if (url === resource + "/claim/receipt" + account + "&requestId=" + submitted && options.method === "GET") {
        return result !== "wrong account" ? Response.json({ status: "rejected", requestId: submitted,
          ...(result === "rejected with code" ? { rejectionCode: "business_mismatch" } : {}) })
          : Response.json({ error: "Session modifiée" }, { status: 409 });
      }
      throw new Error("Unexpected claim receipt request");
    });
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(button("Envoyer la demande")).toBeEnabled());
    await act(async () => claimForm()());
    if (result !== "wrong account") {
      await vi.waitFor(() => expect(button("Soumettre une nouvelle demande")).toBeEnabled());
      expect(host.querySelector<HTMLInputElement>("#claim-email")?.value).toBe(claimContact.email);
      expect(host).toHaveTextContent("Cette tentative n’a pas été approuvée.");
      if (result === "rejected with code") expect(host).toHaveTextContent("Vérifiez que votre demande concerne la bonne fiche du commerce.");
      expect(claimReads).toBe(2);
    } else {
      await vi.waitFor(() => expect(button("Vérifier ma connexion")).toBeEnabled());
      expect(host).toHaveTextContent("Votre brouillon est conservé.");
      expect(host.querySelector("form")).toBeNull();
      expect(claimReads).toBe(1);
    }
    expect(postCount).toBe(1);
  });

  it.each([false, true])("garde la clé seulement pour la même demande normalisée après un résultat incertain (modifiée: %s)", async edited => {
    const posts: Array<typeof claimContact & { requestId: string }> = [];
    const request = claimRequests((method, options) => {
      if (method === "GET") return Response.json({ status: posts.length > 1 ? "pending" : "none" });
      const body = JSON.parse(String(options.body));
      posts.push(body);
      return posts.length === 1
        ? Response.json({ error: "Réponse hors délai" }, { status: 408 })
        : Response.json({ status: "pending", requestId: body.requestId });
    });
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(button("Envoyer la demande")).toBeEnabled());
    await act(async () => claimForm()());
    await vi.waitFor(() => expect(host).toHaveTextContent("L’envoi n’a pas été confirmé."));
    expect(button("Envoyer la demande")).toBeEnabled();
    expect(posts).toEqual([keyedClaim]);

    const form = host.querySelector("form")!;
    const message = edited ? "Je suis le nouveau responsable de cet établissement." : claimContact.message;
    form.querySelector<HTMLTextAreaElement>('[name="message"]')!.value = ` ${message} `;
    await act(async () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await vi.waitFor(() => expect(host).toHaveTextContent("Votre demande est en cours de vérification"));
    expect(posts[1]).toEqual({ ...keyedClaim, message });
    if (edited) expect(posts[1].requestId).not.toBe(posts[0].requestId);
    else expect(posts[1].requestId).toBe(posts[0].requestId);
    expect(request.mock.calls.filter(([url]) => url === claimPath).map(([, options]) => options.method)).toEqual([
      "GET", "POST", "GET", "POST", "GET",
    ]);
  });

  it.each(["approved", "rejected"] as const)("relit le statut après un reçu final portant exactement la clé (%s)", async status => {
    let finish!: (response: Response) => void;
    const readback = new Promise<Response>(resolve => { finish = resolve; });
    const posts: Array<typeof claimContact & { requestId: string }> = [];
    const request = claimRequests((method, options) => {
      if (method === "GET") return posts.length === 1 ? readback : Response.json({ status: posts.length ? "pending" : "none" });
      const body = JSON.parse(String(options.body));
      posts.push(body);
      return Response.json({ status: posts.length === 1 ? status : "pending", requestId: body.requestId });
    });
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(button("Envoyer la demande")).toBeEnabled());
    await act(async () => claimForm()());
    await vi.waitFor(() => expect(request.mock.calls.filter(([url]) => url === claimPath).map(([, options]) => options.method)).toEqual([
      "GET", "POST", "GET",
    ]));
    expect(posts).toEqual([keyedClaim]);
    expect(host).not.toHaveTextContent("Votre demande est en cours de vérification");
    expect(host).not.toHaveTextContent("Votre demande a été approuvée");
    expect(host.querySelector('a[href*="onglet=commerces"]')).toBeNull();

    await act(async () => finish(Response.json(status === "approved" ? { status, managementAvailable: true } : { status })));
    if (status === "approved") {
      await vi.waitFor(() => expect(host).toHaveTextContent("Votre demande a été approuvée"));
      expect(host.querySelector(`a[href="/compte?onglet=commerces&fiche=${placeId}&mode=gestion"]`)).toBeInTheDocument();
      expect(posts).toHaveLength(1);
      return;
    }
    await vi.waitFor(() => expect(button("Soumettre une nouvelle demande")).toBeEnabled());
    expect(host).toHaveTextContent("Votre demande n’a pas été approuvée.");
    expect(posts).toHaveLength(1);
    await act(async () => claimForm()());
    await vi.waitFor(() => expect(host).toHaveTextContent("Votre demande est en cours de vérification"));
    expect(posts).toEqual([keyedClaim, keyedClaim]);
    expect(posts[1].requestId).not.toBe(posts[0].requestId);
  });

  it.each([503, "none"] as const)("conserve le reçu exact approuvé après une lecture de statut %s", async firstRead => {
    let posted = false;
    let statusReads = 0;
    const request = claimRequests((method, options) => {
      if (method === "POST") {
        posted = true;
        return Response.json({ status: "approved", requestId: JSON.parse(String(options.body)).requestId });
      }
      if (!posted) return Response.json({ status: "none" });
      statusReads += 1;
      if (statusReads > 1) return Response.json({ status: "approved", managementAvailable: true });
      return firstRead === 503 ? Response.json({ error: "Statut indisponible" }, { status: 503 })
        : Response.json({ status: "none" });
    });
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(button("Envoyer la demande")).toBeEnabled());
    await act(async () => claimForm()());
    await vi.waitFor(() => expect(statusReads).toBe(1));
    await vi.waitFor(() => expect(host).toHaveTextContent("Le reçu QMAPS confirme que votre envoi a été enregistré."));
    expect(host.querySelector("form")).toBeNull();
    expect(host.querySelector(`a[href="${managementUrl}"]`)).toBeNull();
    const retry = firstRead === 503 ? "Réessayer" : "Actualiser le statut";
    await act(async () => button(retry)!.click());
    await vi.waitFor(() => expect(host.querySelector(`a[href="${managementUrl}"]`)).toHaveTextContent("Gérer cette fiche"));
    expect(request.mock.calls.filter(([url]) => url === claimPath).map(([, options]) => options.method)).toEqual([
      "GET", "POST", "GET", "GET",
    ]);
  });

  it("separates the retry of an ambiguous rejected submission from a new explicit claim", async () => {
    const posts: Array<typeof claimContact & { requestId: string }> = [];
    const savedAttempts = new Map<string, "rejected" | "pending">();
    let latest = "none";
    const request = claimRequests((method, options) => {
      if (method === "GET") return Response.json({ status: latest });
      const body = JSON.parse(String(options.body));
      posts.push(body);
      const previous = savedAttempts.get(body.requestId);
      if (previous) return Response.json({ status: previous, requestId: body.requestId });
      const outcome = posts.length === 1 ? "rejected" : "pending";
      latest = outcome;
      savedAttempts.set(body.requestId, outcome);
      return posts.length === 1
        ? Response.json({ error: "Réponse hors délai" }, { status: 408 })
        : Response.json({ status: latest, requestId: body.requestId });
    });
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(button("Envoyer la demande")).toBeEnabled());
    await act(async () => claimForm()());
    await vi.waitFor(() => expect(host).toHaveTextContent("L’envoi n’a pas été confirmé."));
    expect(host).toHaveTextContent("Votre demande n’a pas été approuvée.");
    expect(savedAttempts.size).toBe(1);
    expect(posts).toEqual([keyedClaim]);

    // Exercise the offered action even on the broken version to distinguish
    // misleading copy from the actual loss of all three fields.
    const offered = button("Reprendre l’envoi précédent") ?? button("Soumettre une nouvelle demande");
    expect(offered).toBeEnabled();
    const offeredLabel = offered!.textContent;
    await act(async () => offered!.click());
    await vi.waitFor(() => expect(button("Soumettre une nouvelle demande")).toBeEnabled());
    expect(posts).toEqual([keyedClaim, keyedClaim]);
    expect(posts[1].requestId).toBe(posts[0].requestId);
    expect(savedAttempts.size).toBe(1);
    const retained = Object.fromEntries(Object.keys(claimContact).map(name => [
      name, host.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[name="${name}"]`)!.value,
    ]));
    expect({ offeredLabel, retained }).toEqual({
      offeredLabel: "Reprendre l’envoi précédent", retained: claimContact,
    });

    await act(async () => button("Soumettre une nouvelle demande")!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Votre demande est en cours de vérification"));
    expect(posts).toEqual([keyedClaim, keyedClaim, keyedClaim]);
    expect(posts[2].requestId).not.toBe(posts[0].requestId);
    expect(savedAttempts.size).toBe(2);
  });

  it.each(["exact", "coded replay", "withdrawn replay", "wrong reference", "session changed"] as const)("retains a terminal replay only with the correct scope after a failed status read (%s)", async mode => {
    const exact = mode !== "wrong reference";
    const posts: Array<typeof claimContact & { requestId: string }> = [];
    let canReadStatus = false;
    const withdrawnReplay = mode === "withdrawn replay";
    const terminalReceipt = withdrawnReplay ? "Cette tentative a été retirée." : "Cette tentative n’a pas été approuvée.";
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (url === api + "me") return Response.json(viewer);
      if (url === placePath) return Response.json({ id: placeId, name: "Restaurant Pilote", city: "Montréal", claimable: true });
      if (url === claimPath && options.method === "POST") {
        const body = JSON.parse(String(options.body));
        posts.push(body);
        if (posts.length === 1) return Response.json({ error: "Réponse hors délai" }, { status: 408 });
        return Response.json({ status: "rejected", requestId: exact ? body.requestId : otherRequestId,
          ...(withdrawnReplay ? { reason: "withdrawn" } : {}),
          ...(mode !== "exact" ? { rejectionCode: "contact_unverified" } : {}) });
      }
      if (url === claimPath && options.method === "GET") {
        if (posts.length === 2 && !canReadStatus) {
          if (mode === "session changed") return Response.json({ error: "Session modifiée" }, { status: 409 });
          return Response.json({ error: "Statut indisponible" }, { status: 503 });
        }
        return Response.json({ status: posts.length ? "rejected" : "none" });
      }
      if (url === resource + "/claim/receipt" + account + "&requestId=" + posts[0]?.requestId && options.method === "GET")
        return Response.json({ error: "Reçu indisponible" }, { status: 503 });
      throw new Error("Unexpected claim route");
    });
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(button("Envoyer la demande")).toBeEnabled());
    await act(async () => claimForm()());
    await vi.waitFor(() => expect(button("Reprendre l’envoi précédent")).toBeEnabled());
    await act(async () => button("Reprendre l’envoi précédent")!.click());
    const changedSession = mode === "session changed";
    await vi.waitFor(() => expect(button(changedSession ? "Vérifier ma connexion" : "Réessayer")).toBeEnabled());
    expect(host.querySelector("form")).toBeNull();
    expect(host.querySelector("a[href*='mode=gestion']")).toBeNull();
    if (exact && !changedSession) expect(host).toHaveTextContent(terminalReceipt);
    else expect(host).not.toHaveTextContent(terminalReceipt);
    if (withdrawnReplay) expect(host).not.toHaveTextContent("Cette tentative n’a pas été approuvée.");
    const contactReason = "Vérifiez vos coordonnées de contact avant de soumettre une nouvelle demande.";
    if (mode === "coded replay") expect(host).toHaveTextContent(contactReason);
    else expect(host).not.toHaveTextContent(contactReason);
    expect(posts).toEqual([keyedClaim, keyedClaim]);
    expect(posts[1].requestId).toBe(posts[0].requestId);
    if (changedSession) {
      expect(host).toHaveTextContent("Session modifiée");
      expect(button("Réessayer")).toBeUndefined();
      return;
    }
    expect(host).toHaveTextContent("Statut indisponible");

    canReadStatus = true;
    const beforeRetry = request.mock.calls.length;
    await act(async () => button("Réessayer")!.click());
    await vi.waitFor(() => expect(button(exact ? "Soumettre une nouvelle demande" : "Reprendre l’envoi précédent")).toBeEnabled());
    expect(host.querySelector<HTMLInputElement>("#claim-email")?.value).toBe(claimContact.email);
    expect(posts).toHaveLength(2);
    const retry = request.mock.calls.slice(beforeRetry);
    expect(retry.map(([, options]) => options.method)).toEqual(exact ? ["GET", "GET"] : ["GET", "GET", "GET"]);
    expect(retry.some(([url]) => url === claimPath)).toBe(true);
  });

  it("keeps the refusal reason from an exact private receipt after a lost response", async () => {
    let submitted: string | undefined;
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (url === api + "me") return Response.json(viewer);
      if (url === placePath) return Response.json({ id: placeId, name: "Restaurant Pilote", claimable: true });
      if (url === claimPath && options.method === "POST") {
        submitted = JSON.parse(String(options.body)).requestId;
        return Response.json({ error: "Réponse hors délai" }, { status: 408 });
      }
      if (submitted && url === resource + "/claim/receipt" + account + "&requestId=" + submitted && options.method === "GET")
        return Response.json({ status: "rejected", rejectionCode: "contact_unverified", requestId: submitted });
      if (url === claimPath && options.method === "GET") return submitted
        ? Response.json({ error: "Statut indisponible" }, { status: 503 })
        : Response.json({ status: "none" });
      throw new Error("Unexpected claim route");
    });
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(button("Envoyer la demande")).toBeEnabled());
    await act(async () => claimForm()());
    await vi.waitFor(() => expect(button("Réessayer")).toBeEnabled());
    expect(host).toHaveTextContent("Cette tentative n’a pas été approuvée.");
    expect(host).toHaveTextContent("Vérifiez vos coordonnées de contact avant de soumettre une nouvelle demande.");
    expect(host).toHaveTextContent("Statut indisponible");
    expect(host.querySelector("form")).toBeNull();
    expect(request.mock.calls.filter(([, options]) => options.method === "POST")).toHaveLength(1);
  });

  it("keeps an exact withdrawal from the private receipt distinct from a status error", async () => {
    let submitted: string | undefined;
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (url === api + "me") return Response.json(viewer);
      if (url === placePath) return Response.json({ id: placeId, name: "Restaurant Pilote", claimable: true });
      if (url === claimPath && options.method === "POST") {
        submitted = JSON.parse(String(options.body)).requestId;
        return Response.json({ error: "Réponse hors délai" }, { status: 408 });
      }
      if (submitted && url === resource + "/claim/receipt" + account + "&requestId=" + submitted && options.method === "GET")
        return Response.json({ status: "rejected", reason: "withdrawn", requestId: submitted });
      if (url === claimPath && options.method === "GET") return submitted
        ? Response.json({ error: "Statut indisponible" }, { status: 503 })
        : Response.json({ status: "none" });
      throw new Error("Unexpected claim route");
    });
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(button("Envoyer la demande")).toBeEnabled());
    await act(async () => claimForm()());
    await vi.waitFor(() => expect(button("Réessayer")).toBeEnabled());
    expect(host).toHaveTextContent("Cette tentative a été retirée.");
    expect(host).toHaveTextContent("Statut indisponible");
    expect(host).not.toHaveTextContent("Cette tentative n’a pas été approuvée.");
    expect(host.querySelector("form")).toBeNull();
    expect(request.mock.calls.filter(([, options]) => options.method === "POST")).toHaveLength(1);
  });

  it.each(["after uncertainty", "during the original POST"])(
    "reopens the same attempt after checking private history without exposing it on another listing (%s)", async timing => {
    const secondId = "a2000000-0000-4000-8000-000000000002";
    const secondPath = api + "places/" + secondId;
    const history = "/compte?onglet=revendications";
    const posts: Array<typeof claimContact & { requestId: string }> = [];
    let finish!: (response: Response) => void;
    const firstReceipt = new Promise<Response>(resolve => { finish = resolve; });
    const timeout = () => Response.json({ error: "Réponse hors délai" }, { status: 408 });
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (url === api + "me") return Response.json({ ...viewer, claim_history_available: true });
      if (url === placePath || url === secondPath + account) return Response.json({
        id: url === placePath ? placeId : secondId,
        name: url === placePath ? "Restaurant Pilote" : "Autre commerce de recette",
        city: "Montréal", claimable: true,
      });
      if (url === claimPath && options.method === "GET") return Response.json({ status: "rejected" });
      if (url === secondPath + "/claim" + account) return Response.json({ status: "rejected" });
      if (url === api + "me/claims" + account) return Response.json({
        items: [
          { placeId, name: "Restaurant Pilote", status: "rejected", createdAt: "2026-12-02T12:43:12Z" },
          { placeId: secondId, name: "Autre commerce de recette", status: "rejected", createdAt: "2026-12-02T15:21:47Z" },
        ], nextAfter: null,
      });
      if (url === claimPath && options.method === "POST") {
        const attempt = JSON.parse(String(options.body));
        posts.push(attempt);
        return posts.length === 1
          ? timing === "during the original POST" ? firstReceipt : timeout()
          : Response.json({ status: "rejected", requestId: attempt.requestId });
      }
      throw new Error("Unexpected claim history route");
    });
    vi.stubGlobal("fetch", request);
    const link = (href: string) => host.querySelector<HTMLAnchorElement>(`a[href="${href}"]`);
    const typed = () => Object.fromEntries(Object.keys(claimContact).map(name => [
      name, host.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[name="${name}"]`)!.value,
    ]));
    await open();
    await vi.waitFor(() => expect(button("Soumettre une nouvelle demande")).toBeEnabled());
    await act(async () => claimForm()());
    if (timing === "after uncertainty") await vi.waitFor(() => expect(button("Reprendre l’envoi précédent")).toBeEnabled());
    else await vi.waitFor(() => expect(button("Envoi…")).toBeDisabled());

    await act(async () => link(history)!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Autre commerce de recette"));
    await act(async () => link(`/compte?fiche=${secondId}&mode=revendication`)!.click());
    await vi.waitFor(() => expect(button("Soumettre une nouvelle demande")).toBeEnabled());
    expect(typed()).toEqual({ contactName: "", email: "", message: "" });
    await act(async () => link(history)!.click());
    await vi.waitFor(() => expect(link(claimPage)).toHaveTextContent("Suivre cette demande"));
    await act(async () => link(claimPage)!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Votre demande n’a pas été approuvée."));
    expect(posts).toHaveLength(1);
    if (timing === "during the original POST") {
      expect(button("Envoi…")).toBeDisabled();
      expect(typed()).toEqual(claimContact);
      await act(async () => finish(timeout()));
      await vi.waitFor(() => expect(button("Reprendre l’envoi précédent")).toBeEnabled());
    }
    expect({ resumed: button("Reprendre l’envoi précédent")?.textContent, typed: typed() }).toEqual({
      resumed: "Reprendre l’envoi précédent", typed: claimContact,
    });
    await act(async () => button("Reprendre l’envoi précédent")!.click());
    await vi.waitFor(() => expect(button("Soumettre une nouvelle demande")).toBeEnabled());
    expect(posts[1]).toEqual(posts[0]);
    expect(typed()).toEqual(claimContact);
  });

  it("drops the workspace draft and attempt when a different account signs in", async () => {
    const secondViewer = { ...viewer, id: "8b4f1522-e183-4dd1-ac9a-02ea0956472b", handle: "qa-other-viewer" };
    let current = viewer;
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (url === api + "me") return Response.json(current);
      if (url === api + "accounts/logout") return new Response(null, { status: 204 });
      if (url === api + "accounts/login") { current = secondViewer; return Response.json({}); }
      if (url === resource + "?account=" + current.id) return Response.json({ id: placeId, name: "Restaurant Pilote", city: "Montréal", claimable: true });
      if (url === claimPath && options.method === "POST") return Response.json({ error: "Réponse hors délai" }, { status: 408 });
      if (url === claimPath || url === resource + "/claim?account=" + secondViewer.id) return Response.json({ status: "rejected" });
      throw new Error("Unexpected claim route for changed viewer");
    });
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(button("Soumettre une nouvelle demande")).toBeEnabled());
    await act(async () => claimForm()());
    await vi.waitFor(() => expect(button("Reprendre l’envoi précédent")).toBeEnabled());
    await act(async () => button("Se déconnecter")!.click());
    await vi.waitFor(() => expect(host.querySelector("#q-handle")).toBeInTheDocument());
    const login = host.querySelector<HTMLInputElement>("#q-handle")!.form!;
    await act(async () => login.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await vi.waitFor(() => expect(button("Soumettre une nouvelle demande")).toBeEnabled());
    expect(button("Reprendre l’envoi précédent")).toBeUndefined();
    expect(host.querySelector<HTMLInputElement>("#claim-contact-name")?.value).toBe("");
    expect(host.querySelector<HTMLInputElement>("#claim-email")?.value).toBe("");
    expect(host.querySelector<HTMLTextAreaElement>("#claim-message")?.value).toBe("");
    expect(request.mock.calls.filter(([url, options]) => url.includes("/claim?") && options.method === "POST"))
      .toHaveLength(1);
  });

  it("does not rotate the key when the generic rejection belongs to an older submission", async () => {
    const posts: Array<typeof claimContact & { requestId: string }> = [];
    const request = claimRequests((method, options) => {
      if (method === "GET") return Response.json({ status: posts.length > 1 ? "pending" : "rejected" });
      const body = JSON.parse(String(options.body));
      posts.push(body);
      return posts.length === 1
        ? Response.json({ error: "Réponse hors délai" }, { status: 408 })
        : Response.json({ status: "pending", requestId: body.requestId });
    });
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(button("Soumettre une nouvelle demande")).toBeEnabled());
    await act(async () => claimForm()());
    await vi.waitFor(() => expect(button("Reprendre l’envoi précédent")).toBeEnabled());
    expect(posts).toEqual([keyedClaim]);
    expect(button("Soumettre une nouvelle demande")).toBeUndefined();
    await act(async () => button("Reprendre l’envoi précédent")!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Votre demande est en cours de vérification"));
    expect(posts).toEqual([keyedClaim, keyedClaim]);
    expect(posts[1].requestId).toBe(posts[0].requestId);
  });

  it.each(["pending", "approved", "rejected"])("ne confirme pas un reçu %s qui renvoie la clé d’une autre tentative", async status => {
    const request = claimRequests(method => method === "POST" ? Response.json({ status, requestId: otherRequestId })
      : Response.json({ status: "none" }));
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(button("Envoyer la demande")).toBeEnabled());
    await act(async () => claimForm()());
    await vi.waitFor(() => expect(host).toHaveTextContent("L’envoi n’a pas été confirmé."));
    expect(button("Envoyer la demande")).toBeEnabled();
    expect(host).not.toHaveTextContent("Votre demande est en cours de vérification");
    expect(host.querySelector('a[href*="onglet=commerces"]')).toBeNull();
    expect(request.mock.calls.filter(([url]) => url === claimPath).map(([, options]) => options.method)).toEqual([
      "GET", "POST", "GET",
    ]);
  });

  it.each([
    { code: 503, afterRetry: "none" },
    { code: 408, afterRetry: "none" },
    { code: 408, afterRetry: "pending" },
  ])("retries only the status read after HTTP $code and an unavailable read ($afterRetry)", async ({ code, afterRetry }) => {
    let reads = 0;
    const request = claimRequests(method => {
      if (method === "POST") return Response.json({ error: "Réponse indisponible" }, { status: code });
      reads += 1;
      return reads === 2
        ? Response.json({ error: "Le statut est momentanément indisponible." }, { status: 503 })
        : Response.json({ status: reads === 1 ? "none" : afterRetry });
    });
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(button("Envoyer la demande")).toBeEnabled());
    const submit = claimForm();
    await act(async () => submit());
    await vi.waitFor(() => expect(host).toHaveTextContent("Le statut est momentanément indisponible."));
    expect(button("Envoyer la demande")).toBeUndefined();
    await act(async () => button("Réessayer")!.click());
    if (afterRetry === "pending") {
      await vi.waitFor(() => expect(host).toHaveTextContent("Votre demande est en cours de vérification"));
      expect(host.querySelector("form")).toBeNull();
      expect(host.querySelector('a[href*="onglet=commerces"]')).toBeNull();
      expect(request.mock.calls.filter(([url]) => url === placePath)).toHaveLength(2);
    } else {
      await vi.waitFor(() => expect(button("Envoyer la demande")).toBeEnabled());
      for (const [name, value] of Object.entries(claimContact))
        expect(host.querySelector(`[name="${name}"]`)).toHaveValue(value);
      expect(request.mock.calls.filter(([url]) => url === placePath)).toHaveLength(3);
    }
    expect(request.mock.calls.filter(([url]) => url === claimPath).map(([, options]) => options.method)).toEqual([
      "GET", "POST", "GET", "GET",
    ]);
  });

  it.each([400, 403])("ne relit pas automatiquement une demande explicitement refusée (%d)", async code => {
    const request = claimRequests(method => method === "POST"
      ? Response.json({ error: "Demande refusée pour cette fiche." }, { status: code })
      : Response.json({ status: "none" }));
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(button("Envoyer la demande")).toBeEnabled());
    await act(async () => claimForm()());
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Demande refusée pour cette fiche."));
    expect(host).not.toHaveTextContent("Votre demande est en cours de vérification");
    for (const [name, value] of Object.entries(claimContact))
      expect(host.querySelector(`[name="${name}"]`)).toHaveValue(value);
    expect(request.mock.calls.filter(([url]) => url === claimPath).map(([, options]) => options.method)).toEqual([
      "GET", "POST",
    ]);
  });

  it("recovers the contact typed before a background status read fails, without submitting it", async () => {
    let available = true;
    const request = claimRequests(() => available
      ? Response.json({ status: "none" })
      : Response.json({ error: "Le statut est momentanément indisponible." }, { status: 503 }));
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(button("Envoyer la demande")).toBeEnabled());
    for (const [name, value] of Object.entries(claimContact)) {
      const field = host.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[name="${name}"]`)!;
      await act(async () => {
        const prototype = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(field, value);
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
    }
    available = false;
    await act(async () => cache.refetchQueries({ queryKey: ["qmaps-own-claim", viewer.id, placeId] }));
    await vi.waitFor(() => expect(host).toHaveTextContent("Le statut est momentanément indisponible."));
    expect(button("Envoyer la demande")).toBeUndefined();
    available = true;
    await act(async () => button("Réessayer")!.click());
    await vi.waitFor(() => expect(button("Envoyer la demande")).toBeEnabled());
    for (const [name, value] of Object.entries(claimContact)) {
      expect(host.querySelector(`[name="${name}"]`)).toHaveValue(value);
    }
    expect(request.mock.calls.filter(([url]) => url === claimPath).map(([, options]) => options.method)).toEqual([
      "GET", "GET", "GET",
    ]);
  });

  it("offers a read-only retry instead of declaring an unknown claim status ineligible", async () => {
    let valid = false;
    const request = claimRequests(() => Response.json({ status: valid ? "none" : "unconfirmed" }));
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(host).toHaveTextContent("Impossible de vérifier le statut de votre demande."));
    expect(host).not.toHaveTextContent("Cette fiche ne peut pas faire l’objet d’une demande de gestion.");
    expect(host.querySelector("form")).toBeNull();
    valid = true;
    await act(async () => button("Réessayer")!.click());
    await vi.waitFor(() => expect(button("Envoyer la demande")).toBeEnabled());
    expect(request.mock.calls.filter(([url]) => url === claimPath).map(([, options]) => options.method)).toEqual(["GET", "GET"]);
  });

  it.each([false, undefined])("does not render a writable form on an ineligible direct link (%s)", async claimable => {
    const request = vi.fn(async (url: string) => {
      if (url === api + "me") return Response.json(viewer);
      if (url === ownedCatalogue) return Response.json([]);
      if (url === placePath) return Response.json({ id: placeId, name: "Restaurant Pilote", city: "Montréal", claimable });
      if (url === claimPath) return Response.json({ status: "none" });
      throw new Error("Unexpected claim route");
    });
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(host).toHaveTextContent(claimable === false
      ? "Cette fiche ne peut pas faire l’objet d’une demande de gestion"
      : "Impossible de vérifier si cette fiche accepte une nouvelle demande"));
    expect(host.querySelector("form")).toBeNull();
    expect(request.mock.calls.filter(([url]) => url === ownedCatalogue)).toHaveLength(claimable === false ? 1 : 0);
    expect(host.querySelector('a[href*="annuaire=qmaps"]')).not.toBeNull();
  });

  it.each([409, 408])("preserves an unconfirmed draft when another attempt from the same account is pending (%d)", async code => {
    let status = "none";
    const posts: Array<typeof claimContact & { requestId: string }> = [];
    const request = claimRequests((method, options) => {
      if (method === "GET") return Response.json({ status });
      const body = JSON.parse(String(options.body));
      posts.push(body);
      if (posts.length === 1) {
        // Simulate the other tab’s already-recorded submission, not this body.
        status = "pending";
        return Response.json({ error: code === 409 ? "La demande n’est plus disponible" : "Réponse hors délai" }, { status: code });
      }
      status = "pending";
      return Response.json({ status, requestId: body.requestId });
    });
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(button("Envoyer la demande")).toBeEnabled());
    await act(async () => claimForm()());
    await vi.waitFor(() => expect(host).toHaveTextContent("Votre demande est en cours de vérification"));
    expect(host.querySelector("form")).toBeNull();
    expect(posts).toHaveLength(1);
    const notice = code === 409 ? "Ce nouvel envoi n’a pas été enregistré." : "Ce nouvel envoi n’a pas pu être confirmé.";
    const informed = host.textContent?.includes(notice);

    status = "rejected";
    await act(async () => button("Actualiser le statut")!.click());
    await vi.waitFor(() => expect(host.querySelector("form")).toBeInTheDocument());
    const retained = Object.fromEntries(Object.keys(claimContact).map(name => [
      name, host.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[name="${name}"]`)!.value,
    ]));
    expect({ informed, retained }).toEqual({ informed: true, retained: claimContact });
    expect(posts).toHaveLength(1);
    const send = button(code === 409 ? "Soumettre une nouvelle demande" : "Reprendre l’envoi précédent");
    expect(send).toBeEnabled();
    await act(async () => send!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Votre demande est en cours de vérification"));
    expect(host).not.toHaveTextContent(notice);
    expect(posts).toEqual([keyedClaim, keyedClaim]);
    if (code === 409) expect(posts[1].requestId).not.toBe(posts[0].requestId);
    else expect(posts[1].requestId).toBe(posts[0].requestId);
  });

  it.each([
    { trigger: "POST", sameAccount: true },
    { trigger: "POST", sameAccount: false },
    { trigger: "GET", sameAccount: false },
  ])("verifies the session after a claim $trigger conflict without replay (same account: $sameAccount)", async ({ trigger, sameAccount }) => {
    const other = { ...viewer, id: claimId, handle: "autre-compte" };
    const otherPath = resource + "/claim?account=" + other.id;
    let current = viewer;
    const posts: { requestId: string }[] = [];
    const changed = () => Response.json({ error: "Session modifiée" }, { status: 409 });
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (url === api + "me") return Response.json(current);
      if (url === resource + "?account=" + current.id && options.method === "GET") return Response.json({
        id: placeId, name: "Restaurant Pilote", city: "Montréal", claimable: true,
      });
      if (url === claimPath && options.method === "GET") return current.id === viewer.id
        ? Response.json({ status: posts.length > 1 ? "pending" : "none" }) : changed();
      if (url === otherPath && options.method === "GET" && current.id === other.id) return Response.json({ status: "none" });
      if (url === claimPath && options.method === "POST") {
        const payload = JSON.parse(String(options.body));
        expect(payload).toEqual(keyedClaim);
        posts.push(payload);
        if (posts.length === 1) {
          current = other;
          return changed();
        }
        expect(current.id).toBe(viewer.id);
        return Response.json({ status: "pending", requestId: payload.requestId });
      }
      throw new Error("Unexpected claim session-check request");
    });
    const reads = () => request.mock.calls.filter(([url, options]) => url.includes("/claim?") && options.method === "GET").map(([url]) => url);
    const field = (name: string) => host.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[name="${name}"]`);
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(button("Envoyer la demande")).toBeEnabled());
    await act(async () => {
      for (const [name, value] of Object.entries(claimContact)) {
        const node = field(name)!;
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node), "value")!.set!.call(node, value);
        node.dispatchEvent(new Event("input", { bubbles: true }));
      }
    });
    if (trigger === "POST") {
      await act(async () => button("Envoyer la demande")!.click());
    } else {
      current = other;
      await act(async () => cache.refetchQueries({ queryKey: ["qmaps-own-claim", viewer.id, placeId], exact: true }));
    }
    await vi.waitFor(() => expect(button("Vérifier ma connexion")).toBeEnabled());
    expect(button("Réessayer")).toBeUndefined();
    expect(host).not.toHaveTextContent("Ce nouvel envoi n’a pas été enregistré.");
    expect(field("email")).toBeNull();
    expect(reads()).toEqual(trigger === "POST" ? [claimPath] : [claimPath, claimPath]);
    expect(posts).toHaveLength(trigger === "POST" ? 1 : 0);

    if (sameAccount) current = viewer;
    const afterClick = request.mock.calls.length;
    await act(async () => button("Vérifier ma connexion")!.click());
    await vi.waitFor(() => expect(button("Envoyer la demande")).toBeEnabled());
    const paths = request.mock.calls.slice(afterClick).map(([url]) => url);
    expect(paths[0]).toBe(api + "me");
    expect(paths.filter(url => url.includes("/claim?"))).toEqual([sameAccount ? claimPath : otherPath]);
    expect(posts).toHaveLength(trigger === "POST" ? 1 : 0);
    for (const [name, value] of Object.entries(claimContact)) expect(field(name)).toHaveValue(sameAccount ? value : "");
    if (sameAccount) {
      await act(async () => button("Envoyer la demande")!.click());
      await vi.waitFor(() => expect(host).toHaveTextContent("Votre demande est en cours de vérification."));
      expect(posts).toHaveLength(2);
      expect(posts[1].requestId).toBe(posts[0].requestId);
    }
  });

  it("allows a rejected claimant to send a new pending request for a still-eligible place", async () => {
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (url === api + "me") return Response.json(viewer);
      if (url === placePath) return Response.json({ id: placeId, name: "Restaurant Pilote", city: "Montréal", claimable: true });
      if (url === claimPath && options.method === "GET") return Response.json({ status: "rejected" });
      if (url === claimPath && options.method === "POST") {
        expect(JSON.parse(String(options.body))).toEqual(keyedClaim);
        return Response.json({ status: "pending" });
      }
      throw new Error("Unexpected claim route");
    });
    vi.stubGlobal("fetch", request);
    await open();

    await vi.waitFor(() => expect(host).toHaveTextContent("Votre demande n’a pas été approuvée"));
    expect(button("Soumettre une nouvelle demande")).toBeEnabled();
    const form = host.querySelector("form")!;
    for (const [name, value] of Object.entries(claimContact)) {
      const field = form.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[name="${name}"]`)!;
      expect(field.value).toBe("");
      field.value = ` ${value} `;
    }
    await act(async () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await vi.waitFor(() => expect(host).toHaveTextContent("Votre demande est en cours de vérification"));
    expect(request.mock.calls.filter(([, options]) => options.method === "POST").map(([url]) => url)).toEqual([claimPath]);
    expect(host.querySelector("form")).toBeNull();
    expect(host.querySelector('a[href*="onglet=commerces"]')).toBeNull();
  });

  it.each([false, undefined])("keeps a rejected claim read-only when the place is not explicitly eligible (%s)", async claimable => {
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (url === api + "me") return Response.json(viewer);
      if (url === ownedCatalogue) return Response.json([anotherOwned]);
      if (url === placePath) return Response.json({ id: placeId, name: "Restaurant Pilote", city: "Montréal", claimable });
      if (url === claimPath && options.method === "GET") return Response.json({ status: "rejected" });
      throw new Error("Unexpected claim route");
    });
    vi.stubGlobal("fetch", request);
    await open();

    await vi.waitFor(() => expect(host).toHaveTextContent("Votre demande n’a pas été approuvée"));
    expect(host.querySelector("form")).toBeNull();
    expect(manageLink()).toBeNull();
    expect(request.mock.calls.map(([url, options]) => [url, options.method])).toEqual([
      [api + "me", "GET"], [placePath, "GET"], [claimPath, "GET"], [placePath, "GET"],
      ...(claimable === false ? [[ownedCatalogue, "GET"]] : []),
    ]);
  });

  it.each([
    [undefined, "Votre demande n’a pas été approuvée."],
    ["superseded", "La fiche a été attribuée à une autre personne."],
  ])("reports the resolved request without offering a second claim while another owner has it (%s)", async (reason, text) => {
    let status = "pending";
    let complete!: (response: Response) => void;
    const freshListing = new Promise<Response>(resolve => { complete = resolve; });
    const data = { id: placeId, name: "Restaurant Pilote", city: "Montréal", claimable: true };
    const listing = vi.fn().mockResolvedValueOnce(Response.json(data)).mockReturnValueOnce(freshListing);
    const request = vi.fn(async (url: string, options: RequestInit) => {
      expect(options.method).toBe("GET");
      if (url === api + "me") return Response.json(viewer);
      if (url === placePath) return listing();
      if (url === ownedCatalogue) return Response.json([]);
      if (url === claimPath) return Response.json(status === "rejected" ? { status, reason } : { status });
      throw new Error("Unexpected claim route");
    });
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(button("Actualiser le statut")).toBeEnabled());
    status = "rejected";
    await act(async () => button("Actualiser le statut")!.click());
    await vi.waitFor(() => expect(listing).toHaveBeenCalledTimes(2));
    expect(host.querySelector("form")).toBeNull();

    await act(async () => complete(Response.json({ ...data, claimable: false })));
    await vi.waitFor(() => expect(host).toHaveTextContent("Cette fiche n’accepte pas de nouvelle demande de gestion."));
    expect(host).toHaveTextContent(text);
    expect(host).not.toHaveTextContent(reason ? "Votre demande n’a pas été approuvée." : "La fiche a été attribuée à une autre personne.");
    expect(host).not.toHaveTextContent("Votre demande est en cours de vérification");
    expect(button("Soumettre une nouvelle demande")).toBeUndefined();
    expect(host.querySelector('a[href*="onglet=commerces"]')).toBeNull();
    expect(request.mock.calls.map(([url, options]) => [url, options.method])).toEqual([
      [api + "me", "GET"], [placePath, "GET"], [claimPath, "GET"], [claimPath, "GET"], [placePath, "GET"],
      [ownedCatalogue, "GET"],
    ]);
  });

  it("n’offre un nouvel envoi volontaire après attribution que si une lecture fraîche confirme la réouverture", async () => {
    let reopened = false;
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (url === api + "me") return Response.json(viewer);
      if (url === ownedCatalogue) return Response.json([]);
      if (url === placePath) return Response.json({ id: placeId, name: "Restaurant Pilote", city: "Montréal", claimable: reopened });
      if (url === claimPath && options.method === "GET") return Response.json({ status: "rejected", reason: "superseded" });
      if (url === claimPath && options.method === "POST") {
        expect(reopened).toBe(true);
        expect(JSON.parse(String(options.body))).toEqual(keyedClaim);
        return Response.json({ status: "pending" });
      }
      throw new Error("Unexpected claim route");
    });
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(host).toHaveTextContent("La fiche a été attribuée à une autre personne."));
    expect(host.querySelector("form")).toBeNull();
    expect(request.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);

    expect(request.mock.calls.filter(([url]) => url === ownedCatalogue)).toHaveLength(1);
    reopened = true;
    await act(async () => cache.refetchQueries({ queryKey: ["qmaps-own-claim", viewer.id, placeId], exact: true }));
    await vi.waitFor(() => expect(button("Soumettre une nouvelle demande")).toBeEnabled());
    expect(host).toHaveTextContent("La fiche a été attribuée à une autre personne.");
    expect(host.querySelector('a[href*="onglet=commerces"]')).toBeNull();
    expect(request.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);

    expect(request.mock.calls.filter(([url]) => url === ownedCatalogue)).toHaveLength(1);
    const form = host.querySelector("form")!;
    for (const [name, value] of Object.entries(claimContact))
      form.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[name="${name}"]`)!.value = value;
    await act(async () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await vi.waitFor(() => expect(host).toHaveTextContent("Votre demande est en cours de vérification"));
    expect(host).not.toHaveTextContent("La fiche a été attribuée à une autre personne.");
    expect(request.mock.calls.filter(([, options]) => options.method === "POST").map(([url]) => url)).toEqual([claimPath]);
  });

  it("offers the exact receipt for an uncertain submission after the listing is awarded elsewhere", async () => {
    const sent: string[] = [];
    const references: string[] = [];
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (url === api + "me") return Response.json(viewer);
      if (url === ownedCatalogue) return Response.json([]);
      if (url === placePath && options.method === "GET") return Response.json({
        id: placeId, name: "Restaurant Pilote", city: "Montréal", claimable: sent.length === 0,
      });
      if (url === claimPath && options.method === "GET") return Response.json(sent.length
        ? { status: "rejected", reason: "superseded" } : { status: "none" });
      if (url === claimPath && options.method === "POST") {
        const payload = JSON.parse(String(options.body));
        sent.push(payload.requestId);
        return Response.json({ error: "Service indisponible" }, { status: 503 });
      }
      if (url.startsWith(resource + "/claim/receipt?") && options.method === "GET") {
        const params = new URLSearchParams(url.split("?")[1]);
        expect(params.get("account")).toBe(viewer.id);
        references.push(params.get("requestId")!);
        return references.length === 1
          ? Response.json({ error: "Service indisponible" }, { status: 503 })
          : Response.json({ status: "rejected", reason: "superseded", requestId: sent[0] });
      }
      throw new Error("Unexpected claim receipt request");
    });
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(button("Envoyer la demande")).toBeEnabled());
    await act(async () => claimForm()());
    await vi.waitFor(() => expect(host).toHaveTextContent("La fiche a été attribuée à une autre personne."));
    expect(host.querySelector("form")).toBeNull();
    expect(references).toEqual([sent[0]]);
    expect(host).toHaveTextContent("Ce nouvel envoi n’a pas pu être confirmé. Votre saisie est conservée.");
    expect(button("Actualiser le statut")).toBeEnabled();
    await act(async () => button("Actualiser le statut")!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Le reçu confirme que ce nouvel envoi n’a pas été approuvé."));
    expect(host.querySelector("form")).toBeNull();
    expect(references).toEqual([sent[0], sent[0]]);
    expect(sent).toHaveLength(1);
  });

  it("rechecks the listing after conflict rather than leaving an unusable resubmit form open", async () => {
    let assigned = false;
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (url === api + "me") return Response.json(viewer);
      if (url === ownedCatalogue) return Response.json([]);
      if (url === placePath) return Response.json({ id: placeId, name: "Restaurant Pilote", city: "Montréal", claimable: !assigned });
      if (url === claimPath && options.method === "GET") return Response.json({ status: "rejected" });
      if (url === claimPath && options.method === "POST") {
        assigned = true;
        return Response.json({ error: "La demande n’est plus disponible" }, { status: 409 });
      }
      throw new Error("Unexpected claim route");
    });
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(button("Soumettre une nouvelle demande")).toBeEnabled());
    for (const [name, value] of Object.entries(claimContact))
      host.querySelector<HTMLInputElement>(`[name="${name}"]`)!.value = value;
    await act(async () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));

    await vi.waitFor(() => expect(host).toHaveTextContent("Cette fiche n’accepte pas de nouvelle demande de gestion."));
    expect(host.querySelector("form")).toBeNull();
    expect(request.mock.calls.filter(([url, options]) => url === claimPath && options.method === "POST")).toHaveLength(1);
    expect(request.mock.calls.filter(([url]) => url === placePath)).toHaveLength(3);
  });

  it.each([401, 409])("masque le motif privé si la relecture d’éligibilité refuse la session (%i)", async status => {
    const nextViewer = status === 401 ? viewer : { ...viewer, id: claimId, handle: "autre-compte" };
    const reason = "Indiquez comment QMAPS peut vérifier votre lien avec le commerce.";
    let accountReads = 0;
    let listingReads = 0;
    let decided = false;
    const request = vi.fn(async (url: string, options: RequestInit) => {
      expect(options.method).toBe("GET");
      if (url === api + "me") return Response.json(++accountReads === 1 ? viewer : nextViewer);
      if (url === resource + "?account=" + (accountReads === 1 ? viewer : nextViewer).id) {
        if (++listingReads === 2) return Response.json({ error: status === 401 ? "Session expirée" : "Session modifiée" }, { status });
        return Response.json({ ...thisOwned, claimable: true });
      }
      if (url === claimPath) return Response.json(decided
        ? { status: "rejected", rejectionCode: "relationship_evidence_missing" } : { status: "pending", claimId });
      if (url === resource + "/claim?account=" + nextViewer.id) return Response.json({ status: "none" });
      throw new Error("Requête inattendue");
    });
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(button("Actualiser le statut")).toBeEnabled());
    decided = true;
    await act(async () => button("Actualiser le statut")!.click());
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).not.toBeNull());
    expect(host).not.toHaveTextContent(reason);
    expect(host).not.toHaveTextContent("Votre demande n’a pas été approuvée.");
    expect(host.querySelector("form")).toBeNull();
    expect(button("Retirer ma demande")).toBeUndefined();
    expect(button("Réessayer")).toBeUndefined();
    expect(button("Vérifier ma connexion")).toBeEnabled();
    expect(request.mock.calls.map(([url]) => url)).toEqual([api + "me", placePath, claimPath, claimPath, placePath]);

    await act(async () => button("Vérifier ma connexion")!.click());
    if (nextViewer.id === viewer.id) {
      await vi.waitFor(() => expect(button("Soumettre une nouvelle demande")).toBeEnabled());
      expect(host).toHaveTextContent(reason);
    } else {
      await vi.waitFor(() => expect(button("Envoyer la demande")).toBeEnabled());
      expect(host).not.toHaveTextContent(reason);
    }
    const resumed = request.mock.calls.slice(5).map(([url]) => url);
    expect(resumed[0]).toBe(api + "me");
    expect(resumed.filter(url => url !== resource + "?account=" + nextViewer.id)).toEqual([api + "me", resource + "/claim?account=" + nextViewer.id]);
    expect(request.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
  });

  it("keeps the confirmed refusal and an eligibility retry rather than falling back to a stale place", async () => {
    let status = "pending";
    let available = true;
    const request = vi.fn(async (url: string) => {
      if (url === api + "me") return Response.json(viewer);
      if (url === placePath) return available
        ? Response.json({ id: placeId, name: "Restaurant Pilote", city: "Montréal", claimable: true })
        : Response.json({ error: "Service indisponible" }, { status: 503 });
      if (url === claimPath) return Response.json({ status });
      throw new Error("Unexpected claim route");
    });
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(button("Actualiser le statut")).toBeEnabled());
    status = "rejected";
    available = false;
    await act(async () => button("Actualiser le statut")!.click());

    await vi.waitFor(() => expect(host).toHaveTextContent("Impossible de vérifier si cette fiche accepte une nouvelle demande."));
    expect(host).toHaveTextContent("Votre demande n’a pas été approuvée.");
    expect(host.querySelector("form")).toBeNull();
    available = true;
    await act(async () => button("Réessayer")!.click());
    await vi.waitFor(() => expect(button("Soumettre une nouvelle demande")).toBeEnabled());
  });

  it("blocks direct claim links to demos before accessing the claim route", async () => {
    const demo = "a9bf0001-0000-4000-8000-000000000002";
    const demoPath = api + "places/" + demo + account;
    const request = vi.fn(async (url: string) => {
      if (url === api + "me") return Response.json(viewer);
      if (url === demoPath) return Response.json({ id: demo, name: "QMAPS Démo — Café du quartier", city: "Montréal", claimable: true });
      throw new Error("Unexpected claim route");
    });
    vi.stubGlobal("fetch", request);
    await open(`/compte?fiche=${demo}&mode=revendication`);
    await vi.waitFor(() => expect(host).toHaveTextContent("Une fiche d’exemple ne peut pas faire l’objet d’une demande de gestion"));
    expect(request.mock.calls.map(([url]) => url)).toEqual([api + "me", demoPath]);
  });
});

describe("deciding a claim in the QMAPS console", () => {
  const overviewPath = api + "console" + account;
  const queuePath = api + "console/claims" + account;
  const detailPath = api + "console/claims/" + claimId + account;
  const approvePath = api + "console/claims/" + claimId + "/approve" + account;
  const rejectPath = api + "console/claims/" + claimId + "/reject" + account;
  const codedRejectPath = api + "console/claims/" + claimId + "/reject-with-reason" + account;
  const pendingRow = { id: claimId, placeId, placeName: "Restaurant Pilote", ...claimContact, createdAt: "2026-11-30T12:00:00Z" };
  const confirmLabel = "Confirmer l’attribution";
  const rejectLabel = "Confirmer le refus";
  const approvedDetail = { id: claimId, status: "approved", decidedByViewer: true, attributionConfirmed: true };
  const unconfirmed = "Le serveur n’a pas confirmé cette décision.";
  const retryDecision = "Relire la décision";

  it.each(["same administrator", "another administrator"])("retains an uncertain decision across account navigation (%s)", async scenario => {
    const admin = { ...viewer, roles: ["admin"] };
    const otherAdmin = { ...admin, id: "6e3dc6a6-d226-4473-a9eb-62d5d20e343f" };
    const otherQueue = api + "console/claims?account=" + otherAdmin.id;
    const otherConsole = api + "console?account=" + otherAdmin.id;
    let current = admin;
    let submitted = false;
    let reads = 0;
    let returning = false;
    let finishRefresh!: (response: Response) => void;
    const refuseChangedAccount = () => Response.json({ error: "Session modifiée" }, { status: 409 });
    const request = vi.fn(async (url: string, options?: RequestInit) => {
      if (url === api + "me") return Response.json(current);
      if (url === overviewPath || url === otherConsole) {
        return Response.json({ places: 1, accounts: 2, media: 0, database: "PostgreSQL" });
      }
      if (url === queuePath && returning) {
        returning = false;
        return new Promise<Response>(resolve => { finishRefresh = resolve; });
      }
      if (url === queuePath) return current === admin ? Response.json(submitted ? [] : [pendingRow]) : refuseChangedAccount();
      if (url === otherQueue) return current === otherAdmin ? Response.json([]) : refuseChangedAccount();
      if (url === approvePath && options?.method === "POST") {
        submitted = true;
        return Response.json({ error: "Réponse perdue" }, { status: 503 });
      }
      if (url === detailPath && options?.method === "GET") {
        reads++;
        if (current !== admin) return refuseChangedAccount();
        if (reads === 1) return Response.json({ error: "Reçu temporairement indisponible" }, { status: 503 });
        return Response.json(approvedDetail);
      }
      if (options?.method === "GET") return Response.json([]);
      throw new Error("Unexpected console claim route");
    });
    vi.stubGlobal("fetch", request);
    await open("/console");
    await vi.waitFor(() => expect(button("Examiner la demande")).toBeEnabled());
    await act(async () => button("Examiner la demande")!.click());
    await act(async () => host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    await act(async () => button(confirmLabel)!.click());
    await vi.waitFor(() => expect(button(retryDecision)).toBeEnabled());
    expect(reads).toBe(1);

    await act(async () => host.querySelector<HTMLAnchorElement>('header a[href="/compte"]')!.click());
    await vi.waitFor(() => expect(host.querySelector("h1")).toHaveTextContent("Mon espace QMAPS"));
    expect(button(retryDecision)).toBeUndefined();
    // A fast return can display a cached empty queue during the refetch.
    // Its text alone does not mean the receipt can be reopened yet.
    cache.setQueryData([...ownedAdminQueryKey(admin.id), "claims"], []);
    returning = true;
    await act(async () => host.querySelector<HTMLAnchorElement>('header a[href="/console"]')!.click());
    await vi.waitFor(() => expect(finishRefresh).toBeTypeOf("function"));
    expect(button(retryDecision)).toBeDisabled();
    expect(reads).toBe(1);
    await act(async () => finishRefresh(Response.json([])));
    await vi.waitFor(() => {
      expect(host).toHaveTextContent("Aucune demande en attente.");
      expect(button(retryDecision)).toBeEnabled();
    });
    expect(reads).toBe(1);

    if (scenario === "same administrator") {
      await act(async () => button(retryDecision)!.click());
      await vi.waitFor(() => expect(host).toHaveTextContent("Demande approuvée. La fiche a été attribuée."));
    } else {
      current = otherAdmin;
      await act(async () => button(retryDecision)!.click());
      await vi.waitFor(() => expect(button("Vérifier ma connexion")).toBeEnabled());
      expect(host).not.toHaveTextContent(pendingRow.placeName);
      await act(async () => button("Vérifier ma connexion")!.click());
      await vi.waitFor(() => expect(request.mock.calls.some(([url]) => url === otherQueue)).toBe(true));
      expect(host).not.toHaveTextContent("Demande approuvée. La fiche a été attribuée.");
      expect(button(retryDecision)).toBeUndefined();

      current = admin;
      await vi.waitFor(() => expect(button("Actualiser")).toBeEnabled());
      await act(async () => button("Actualiser")!.click());
      await vi.waitFor(() => expect(button("Vérifier ma connexion")).toBeEnabled());
      await act(async () => button("Vérifier ma connexion")!.click());
      await vi.waitFor(() => expect(host).toHaveTextContent("Aucune demande en attente."));
    }
    expect(button(retryDecision)).toBeUndefined();
    expect(reads).toBe(2);
    expect(request.mock.calls.filter(([, options]) => options?.method === "POST").map(([url]) => url)).toEqual([approvePath]);
  });

  it.each(["match", "mismatch", "legacy after capability"])("needs an exact receipt for the selected applicant-facing reason (%s)", async mode => {
    const matches = mode === "match";
    const rolledBack = mode === "legacy after capability";
    let pending = true;
    const request = vi.fn(async (url: string, options?: RequestInit) => {
      if (url === api + "me") return Response.json({ ...viewer, roles: ["admin"] });
      if (url === overviewPath) return Response.json({ places: 1, accounts: 1, media: 0, database: "PostgreSQL", claim_rejection_reason_available: true });
      if (url === "/qmaps-release.json") return Response.json({ sha: "a".repeat(40) });
      if (["console/listing-reports", "console/photo-reports", "console/closures"].some(route => url === api + route + account)) return Response.json([]);
      if (url === queuePath) return Response.json(pending ? [pendingRow] : []);
      if (url === codedRejectPath && options?.method === "POST") {
        expect(JSON.parse(String(options.body))).toEqual({ confirmed: true, rejectionCode: "contact_unverified" });
        if (rolledBack) return Response.json({ error: "Introuvable" }, { status: 404 });
        pending = false;
        return Response.json({ error: "Réponse perdue" }, { status: 408 });
      }
      if (url === detailPath && options?.method === "GET") return Response.json({
        id: claimId, status: "rejected", decidedByViewer: true, attributionConfirmed: false,
        rejectionCode: matches ? "contact_unverified" : "business_mismatch",
      });
      throw new Error("Unexpected console claim route");
    });
    vi.stubGlobal("fetch", request);
    await open("/console");
    await vi.waitFor(() => expect(button("Examiner la demande")).toBeEnabled());
    await act(async () => button("Examiner la demande")!.click());
    await act(async () => button("Refuser")!.click());
    const reason = host.querySelector<HTMLSelectElement>('select[name="claim-rejection-code"]');
    expect(reason).toBeInTheDocument();
    expect(button(rejectLabel)).toBeDisabled();
    await act(async () => {
      reason!.value = "contact_unverified";
      reason!.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    await vi.waitFor(() => expect(button(rejectLabel)).toBeEnabled());
    await act(async () => button(rejectLabel)!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent(matches ? "Demande refusée. Motif enregistré." :
      rolledBack ? "Ce serveur ne confirme pas la disponibilité des motifs de refus." : unconfirmed));
    expect(request.mock.calls.filter(([, options]) => options?.method === "POST").map(([url]) => url)).toEqual([codedRejectPath]);
    expect(request.mock.calls.filter(([url]) => url === detailPath)).toHaveLength(rolledBack ? 0 : 1);
    if (!matches) expect(host).not.toHaveTextContent("Demande refusée. Motif enregistré.");
  });

  it.each([
    { code: 401, message: "Session expirée", next: "admin" },
    { code: 401, message: "Session expirée", next: "guest" },
    { code: 409, message: "Session modifiée", next: "client" },
    { code: 409, message: "Session modifiée", next: "other admin" },
    { code: 503, message: "File temporairement indisponible", next: "admin" },
  ])("recovers an initial $code claim queue read ($next) without sending a decision", async ({ code, message, next }) => {
    const admin = { ...viewer, roles: ["admin"] };
    const client = { ...viewer, id: placeId };
    const otherAdmin = { ...client, roles: ["admin"] };
    const otherAccount = "?account=" + otherAdmin.id;
    const otherQueue = api + "console/claims" + otherAccount;
    const otherName = "Autre commerce de recette";
    const closurePath = api + "console/closures" + account;
    let current: typeof viewer | null = admin;
    let firstQueue = true;
    let refuseFirstQueue!: (reply: Response) => void;
    const firstReply = new Promise<Response>(resolve => { refuseFirstQueue = resolve; });
    const request = vi.fn(async (url: string, options?: RequestInit) => {
      expect(options?.method ?? "GET").toBe("GET");
      if (url === api + "me") return current ? Response.json(current)
        : Response.json({ error: "Connexion requise" }, { status: 401 });
      if (url === overviewPath || url === api + "console" + otherAccount)
        return Response.json({ places: 1, accounts: 1, media: 0, database: "PostgreSQL" });
      if (url === "/qmaps-release.json") return Response.json({ sha: "a".repeat(40) });
      if (url === "/api/v1/release") return Response.json({ service: "QMAPS", component: "api", sha: "b".repeat(40) });
      if (url === closurePath || url === api + "console/closures" + otherAccount) return Response.json([{
        id: otherRequestId, user_id: placeId, status: "processing", requested_at: pendingRow.createdAt,
      }]);
      if (["console/listing-reports", "console/photo-reports"]
        .some(route => url === api + route + account || url === api + route + otherAccount)) return Response.json([]);
      if (url === otherQueue) return Response.json([{ ...pendingRow, placeName: otherName }]);
      if (url === queuePath) {
        if (!firstQueue) return Response.json([pendingRow]);
        firstQueue = false;
        return firstReply;
      }
      throw new Error("Unexpected console claim route");
    });
    vi.stubGlobal("fetch", request);
    await open("/console");
    await vi.waitFor(() => expect(request.mock.calls.some(([url]) => url === queuePath)).toBe(true));
    await act(async () => refuseFirstQueue(Response.json({ error: message }, { status: code })));
    const retry = code === 503 ? "Réessayer" : "Vérifier ma connexion";
    await vi.waitFor(() => expect(button(retry)).toBeEnabled());
    expect(button("Examiner la demande")).toBeUndefined();
    expect(host).toHaveTextContent(message);
    const closureInput = () => host.querySelector<HTMLInputElement>('[aria-label="Numéro de demande vérifié"]');
    await vi.waitFor(() => expect(closureInput()).toBeInTheDocument());
    const originalInput = closureInput()!;
    await act(async () => {
      originalInput.closest("details")!.open = true;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(originalInput, "demande de recette");
      originalInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(originalInput).toHaveValue("demande de recette");
    const offset = request.mock.calls.length;
    if (next !== "admin") current = next === "guest" ? null : next === "client" ? client : otherAdmin;
    await act(async () => button(retry)!.click());
    if (next === "admin") {
      await vi.waitFor(() => expect(button("Examiner la demande")).toBeEnabled());
      expect(host).toHaveTextContent(pendingRow.placeName);
      expect(closureInput()).toBe(originalInput);
      expect(closureInput()).toHaveValue("demande de recette");
    } else if (next === "other admin") {
      await vi.waitFor(() => expect(host).toHaveTextContent(otherName));
      await vi.waitFor(() => expect(closureInput()).toHaveValue(""));
      expect(closureInput()).not.toBe(originalInput);
    } else {
      await vi.waitFor(() => expect(host).toHaveTextContent(next === "guest" ? "Identifiant" : "Accès propriétaire requis."));
      expect(host).not.toHaveTextContent("Demandes de gestion des fiches");
      expect(closureInput()).toBeNull();
    }
    const retried = request.mock.calls.slice(offset).map(([url]) => url);
    if (next === "other admin") {
      expect(retried.filter(url => url === api + "me" || url.includes("/console/claims")))
        .toEqual([api + "me", otherQueue]);
    } else {
      expect(retried).toEqual(code === 503 ? [queuePath] : next === "admin" ? [api + "me", queuePath] : [api + "me"]);
    }
    expect(request.mock.calls.every(([, options]) => (options?.method ?? "GET") === "GET")).toBe(true);
  });

  async function openApproval(replies: {
    queue: () => Response | Promise<Response>;
    post: (signal: AbortSignal | null | undefined) => Response | Promise<Response>;
    detail?: (signal: AbortSignal | null | undefined) => Response | Promise<Response>;
    identity?: () => Response;
  }, decision: "approve" | "reject" = "approve") {
    const request = vi.fn(async (url: string, options?: RequestInit) => {
      if (url === api + "me") return replies.identity?.() ?? Response.json({ ...viewer, roles: ["admin"] });
      if (url === overviewPath) return Response.json({ places: 1, accounts: 1, media: 0, database: "PostgreSQL" });
      if (url === "/qmaps-release.json") return Response.json({ sha: "a".repeat(40) });
      if (url === "/api/v1/release") return Response.json({ service: "QMAPS", component: "api", sha: "b".repeat(40) });
      if (["console/listing-reports" + account, "console/photo-reports" + account, "console/closures" + account].some(route => url === api + route)) return Response.json([]);
      if (url === queuePath && options?.method === "GET") return replies.queue();
      if (url === detailPath && options?.method === "GET") return replies.detail?.(options.signal) ?? Response.json({ error: "Introuvable" }, { status: 404 });
      if (url === (decision === "approve" ? approvePath : rejectPath) && options?.method === "POST") {
        expect(JSON.parse(String(options.body))).toEqual({ confirmed: true });
        return replies.post(options.signal);
      }
      throw new Error("Unexpected console claim route");
    });
    vi.stubGlobal("fetch", request);
    await open("/console");
    await vi.waitFor(() => expect(button("Examiner la demande")).toBeEnabled());
    await act(async () => button("Examiner la demande")!.click());
    if (decision === "reject") await act(async () => button("Refuser")!.click());
    await act(async () => host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    expect(button(decision === "approve" ? confirmLabel : rejectLabel)).toBeEnabled();
    return () => request.mock.calls.flatMap(([url, options]) =>
      url === queuePath || url === detailPath || options?.method === "POST" ? [[options?.method, url]] : []);
  }

  it.each(["POST", "GET"])("bounds a stalled claim decision %s and verifies the exact receipt without resending", async stalled => {
    let submitted = false;
    let exactReads = 0;
    let stalledSignal: AbortSignal | null | undefined;
    const never = new Promise<Response>(() => {});
    const requests = await openApproval({
      queue: () => Response.json(submitted ? [] : [pendingRow]),
      post: signal => {
        submitted = true;
        if (stalled !== "POST") return Response.json({ status: "approved" });
        stalledSignal = signal;
        return never;
      },
      detail: signal => {
        if (++exactReads === 1 && stalled === "GET") {
          stalledSignal = signal;
          return never;
        }
        return Response.json(approvedDetail);
      },
    });
    vi.useFakeTimers();
    try {
      await act(async () => button(confirmLabel)!.click());
      expect(stalledSignal?.aborted).toBe(false);
      await act(async () => vi.advanceTimersByTimeAsync(8_000));
      expect(stalledSignal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
    if (stalled === "GET") {
      await vi.waitFor(() => expect(button(retryDecision)).toBeEnabled());
      expect(host).not.toHaveTextContent("La fiche a été attribuée.");
      await act(async () => button(retryDecision)!.click());
    }
    await vi.waitFor(() => expect(host).toHaveTextContent("Demande approuvée. La fiche a été attribuée."));
    expect(requests().filter(([method]) => method === "POST")).toEqual([["POST", approvePath]]);
    expect(requests().filter(([, url]) => url === detailPath)).toEqual(
      Array.from({ length: stalled === "GET" ? 2 : 1 }, () => ["GET", detailPath]),
    );
  });

  it("keeps the receipt when the administrator leaves while the decision request is still in flight", async () => {
    let finishPost!: (response: Response) => void;
    const post = new Promise<Response>(resolve => { finishPost = resolve; });
    let submitted = false;
    const requests = await openApproval({
      queue: () => Response.json(submitted ? [] : [pendingRow]),
      post: () => { submitted = true; return post; },
      detail: () => Response.json(approvedDetail),
    });
    await act(async () => button(confirmLabel)!.click());
    await vi.waitFor(() => expect(submitted).toBe(true));

    await act(async () => host.querySelector<HTMLAnchorElement>('header a[href="/compte"]')!.click());
    await vi.waitFor(() => expect(host.querySelector("h1")).toHaveTextContent("Mon espace QMAPS"));
    await act(async () => finishPost(Response.json({ error: "Réponse perdue" }, { status: 503 })));
    expect(requests().filter(([, url]) => url === detailPath)).toHaveLength(0);
    await act(async () => host.querySelector<HTMLAnchorElement>('header a[href="/console"]')!.click());
    await vi.waitFor(() => expect(button(retryDecision)).toBeEnabled());

    await act(async () => button(retryDecision)!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Demande approuvée. La fiche a été attribuée."));
    expect(requests().filter(([method]) => method === "POST")).toEqual([["POST", approvePath]]);
    expect(requests().filter(([, url]) => url === detailPath)).toEqual([["GET", detailPath]]);
  });

  it.each([
    { code: 401, message: "Connexion requise" },
    { code: 403, message: "Accès propriétaire requis" },
  ])("rechecks the same admin and a fresh queue after a late HTTP $code read refusal", async ({ code, message }) => {
    let reads = 0, identities = 0;
    let finish!: (reply: Response) => void;
    const freshQueue = new Promise<Response>(resolve => { finish = resolve; });
    const requests = await openApproval({
      identity: () => { identities++; return Response.json({ ...viewer, roles: ["admin"] }); },
      queue: () => ++reads === 1 ? Response.json([pendingRow]) : reads === 2
        ? Response.json({ error: message }, { status: code }) : freshQueue,
      post: () => { throw new Error("Unexpected decision"); },
    });
    expect(host).toHaveTextContent(pendingRow.email);
    await act(async () => button("Actualiser")!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent(message));
    expect(host).not.toHaveTextContent(pendingRow.email);
    expect(button("Réessayer")).toBeUndefined();
    expect(button("Vérifier ma connexion")).toBeEnabled();
    expect(button(confirmLabel)).toBeUndefined();

    await vi.waitFor(() => expect(button("Actualiser")).toBeEnabled());
    await act(async () => button("Actualiser")!.click());
    await vi.waitFor(() => expect(button("Actualiser")).toBeEnabled());
    expect(identities).toBe(1);
    expect(requests()).toEqual([["GET", queuePath], ["GET", queuePath]]);

    await act(async () => button("Vérifier ma connexion")!.click());
    await vi.waitFor(() => expect(requests()).toHaveLength(3));
    expect(identities).toBe(2);
    expect(button("Vérifier ma connexion")).toBeDisabled();
    expect(button("Examiner la demande")).toBeUndefined();
    await act(async () => finish(Response.json([pendingRow])));
    await vi.waitFor(() => expect(button("Examiner la demande")).toBeEnabled());
    expect(host).not.toHaveTextContent(pendingRow.email);
    expect(button(confirmLabel)).toBeUndefined();
    await act(async () => button("Examiner la demande")!.click());
    expect(button(confirmLabel)).toBeDisabled();
    expect(requests()).toEqual([["GET", queuePath], ["GET", queuePath], ["GET", queuePath]]);
  });

  it("hides unresolved details during a queue refusal and preserves the exact decision read after verification", async () => {
    let attempted = false;
    let identities = 0;
    const requests = await openApproval({
      identity: () => { identities++; return Response.json({ ...viewer, roles: ["admin"] }); },
      queue: () => attempted && identities === 1
        ? Response.json({ error: "Session modifiée" }, { status: 409 }) : Response.json([pendingRow]),
      post: () => {
        attempted = true;
        return Response.json({ error: "Réponse indisponible" }, { status: 503 });
      },
      detail: () => identities === 1
        ? Response.json({ error: "Réponse indisponible" }, { status: 503 }) : Response.json(approvedDetail),
    });
    await act(async () => button(confirmLabel)!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Session modifiée"));
    expect(button("Vérifier ma connexion")).toBeEnabled();
    expect(host).not.toHaveTextContent(pendingRow.placeName);
    expect(button(retryDecision)).toBeUndefined();
    expect(button(confirmLabel)).toBeUndefined();
    const denied = [["GET", queuePath], ["POST", approvePath], ["GET", detailPath], ["GET", queuePath]];
    expect(requests()).toEqual(denied);
    await act(async () => button("Vérifier ma connexion")!.click());
    await vi.waitFor(() => expect(button(retryDecision)).toBeEnabled());
    expect(button(confirmLabel)).toBeUndefined();
    expect(requests()).toEqual([...denied, ["GET", queuePath]]);
    await act(async () => button(retryDecision)!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Demande approuvée. La fiche a été attribuée."));
    expect(requests()).toEqual([...denied, ["GET", queuePath], ["GET", detailPath], ["GET", queuePath]]);
  });

  it.each([
    { code: 401, message: "Session expirée", sameAdmin: true, identityOutage: true },
    { code: 403, message: "Accès propriétaire requis", sameAdmin: true, identityOutage: false },
    { code: 409, message: "Session modifiée", sameAdmin: true, identityOutage: false },
    { code: 409, message: "Session modifiée", sameAdmin: false, identityOutage: false },
  ])("holds the uncertain decision when its receipt returns $code (same admin: $sameAdmin)", async ({ code, message, sameAdmin, identityOutage }) => {
    const admin = { ...viewer, roles: ["admin"] };
    const other = { ...viewer, id: placeId };
    let identities = 0;
    let receiptReads = 0;
    let pending = true;
    const requests = await openApproval({
      identity: () => {
        identities++;
        if (identities === 2 && identityOutage) return Response.json({ error: "Lecture indisponible" }, { status: 503 });
        return Response.json(identities === 1 || sameAdmin ? admin : other);
      },
      queue: () => Response.json(pending ? [pendingRow] : []),
      post: () => Response.json({ error: "Réponse perdue" }, { status: 503 }),
      detail: () => {
        if (++receiptReads === 1) return Response.json({ error: message }, { status: code });
        // Even after the right account returns, a stale pending receipt is not a refusal.
        if (code === 401 && receiptReads === 2) {
          return Response.json({ ...approvedDetail, status: "pending", decidedByViewer: false, attributionConfirmed: false });
        }
        pending = false;
        return Response.json(approvedDetail);
      },
    });
    await act(async () => button(confirmLabel)!.click());
    const recovery = () => button("Vérifier ma connexion");
    await vi.waitFor(() => expect(recovery()).toBeEnabled());
    const lost = [["GET", queuePath], ["POST", approvePath], ["GET", detailPath]];
    expect(host).toHaveTextContent(unconfirmed);
    expect(button(confirmLabel)).toBeUndefined();
    expect(button("Examiner la demande")).toBeUndefined();
    expect(host).not.toHaveTextContent(pendingRow.placeName);
    expect(requests()).toEqual(lost);
    expect(identities).toBe(1);
    await act(async () => cache.refetchQueries({ queryKey: ["qmaps-admin", viewer.id, "claims"], type: "active" }));
    expect(requests()).toEqual(lost);

    if (identityOutage) {
      await act(async () => recovery()!.click());
      await vi.waitFor(() => expect(host).toHaveTextContent("Impossible de vérifier votre connexion."));
      expect(recovery()).toBeEnabled();
      expect(button("Examiner la demande")).toBeUndefined();
      expect(requests()).toEqual(lost);
    }
    await act(async () => recovery()!.click());
    expect(identities).toBe(identityOutage ? 3 : 2);
    if (!sameAdmin) {
      await vi.waitFor(() => expect(host).toHaveTextContent("Accès propriétaire requis."));
      expect(host).not.toHaveTextContent("Demandes de gestion des fiches");
      expect(requests()).toEqual(lost);
      return;
    }
    const recovered = [...lost, ["GET", detailPath], ["GET", queuePath]];
    if (code === 401) {
      await vi.waitFor(() => expect(button(retryDecision)).toBeEnabled());
      expect(button(confirmLabel)).toBeUndefined();
      expect(button("Examiner la demande")).toBeDisabled();
      expect(requests()).toEqual(recovered);
      await act(async () => button(retryDecision)!.click());
      recovered.push(["GET", detailPath], ["GET", queuePath]);
    }
    await vi.waitFor(() => expect(host).toHaveTextContent("Demande approuvée. La fiche a été attribuée."));
    expect(requests()).toEqual(recovered);
  });

  it("does not treat a non-session 409 on the receipt as a change of administrator", async () => {
    const requests = await openApproval({
      queue: () => Response.json([pendingRow]),
      post: () => Response.json({ error: "Réponse perdue" }, { status: 503 }),
      detail: () => Response.json({ error: "La demande n’est plus disponible" }, { status: 409 }),
    });
    await act(async () => button(confirmLabel)!.click());
    await vi.waitFor(() => expect(requests()).toEqual([
      ["GET", queuePath], ["POST", approvePath], ["GET", detailPath], ["GET", queuePath],
    ]));
    expect(host).toHaveTextContent(unconfirmed);
    expect(button("Vérifier ma connexion")).toBeUndefined();
  });

  it.each([
    { decision: "approve" as const, flag: "decidedByViewer", value: false },
    { decision: "reject" as const, flag: "decidedByViewer", value: false },
    { decision: "approve" as const, flag: "attributionConfirmed", value: undefined },
    { decision: "approve" as const, flag: "id", value: placeId },
  ])("does not confirm $decision from a nominal POST when the exact receipt differs in $flag", async ({ decision, flag, value }) => {
    const approving = decision === "approve";
    const status = approving ? "approved" : "rejected";
    let pending = true;
    const requests = await openApproval({
      queue: () => Response.json(pending ? [pendingRow] : []),
      post: () => {
        // The idempotent decision endpoint also returns this status for a prior decision by another administrator.
        pending = false;
        return Response.json({ status });
      },
      detail: () => Response.json({ ...approvedDetail, status, attributionConfirmed: approving, [flag]: value }),
    }, decision);
    await act(async () => button(approving ? confirmLabel : rejectLabel)!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Aucune demande en attente."));
    expect(host).toHaveTextContent(unconfirmed);
    expect(host).not.toHaveTextContent(approving ? "La fiche a été attribuée." : "Demande refusée.");
    expect(requests()).toEqual([
      ["GET", queuePath], ["POST", approving ? approvePath : rejectPath], ["GET", detailPath], ["GET", queuePath],
    ]);
  });

  it.each(["approve" as const, "reject" as const])("preserves reported %s status without confirming authorship on the old API", async decision => {
    const approving = decision === "approve";
    let pending = true;
    const requests = await openApproval({
      queue: () => Response.json(pending ? [pendingRow] : []),
      post: () => {
        pending = false;
        return Response.json({ status: approving ? "approved" : "rejected" });
      },
    }, decision);
    await act(async () => button(approving ? confirmLabel : rejectLabel)!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Aucune demande en attente."));
    expect(host.querySelector('[role="status"]')).toHaveTextContent(
      approving ? "Statut retourné : demande approuvée. L’auteur de la décision et l’attribution ne sont pas vérifiés."
        : "Statut retourné : demande refusée. L’auteur de la décision n’est pas vérifié.");
    expect(host).not.toHaveTextContent("La fiche a été attribuée.");
    expect(requests()).toEqual([
      ["GET", queuePath], ["POST", approving ? approvePath : rejectPath], ["GET", detailPath], ["GET", queuePath],
    ]);
  });

  it.each([503, 408, "réseau"])("se replie sur la file de l’ancienne API après un reçu perdu (%s) sans déduire le verdict d’une file vide", async failure => {
    let pending = true;
    const requests = await openApproval({
      queue: () => Response.json(pending ? [pendingRow] : []),
      post: () => {
        pending = false;
        if (typeof failure !== "number") throw new TypeError("Connexion interrompue");
        return Response.json({ error: "Réponse temporairement indisponible" }, { status: failure });
      },
    });
    await act(async () => button(confirmLabel)!.click());
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Le serveur n’a pas confirmé cette décision."));
    await vi.waitFor(() => expect(host).toHaveTextContent("Aucune demande en attente."));
    expect(button("Examiner la demande")).not.toBeDefined();
    expect(host).not.toHaveTextContent("La fiche a été attribuée");
    expect(host).not.toHaveTextContent("Demande refusée.");
    expect(host).not.toHaveTextContent(pendingRow.email);
    expect(requests()).toEqual([["GET", queuePath], ["POST", approvePath], ["GET", detailPath], ["GET", queuePath]]);
  });

  it("ne réémet pas la décision si la vérification échoue et permet une reprise en lecture seule", async () => {
    let unavailable = false;
    const requests = await openApproval({
      queue: () => unavailable
        ? Response.json({ error: "File temporairement indisponible" }, { status: 503 })
        : Response.json([pendingRow]),
      post: () => {
        unavailable = true;
        return Response.json({ error: "Réponse temporairement indisponible" }, { status: 503 });
      },
    });
    await act(async () => button(confirmLabel)!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("File temporairement indisponible"));
    expect(host).toHaveTextContent("Le serveur n’a pas confirmé cette décision.");
    expect(button(confirmLabel)?.disabled ?? true).toBe(true);
    expect(requests()).toEqual([["GET", queuePath], ["POST", approvePath], ["GET", detailPath], ["GET", queuePath]]);

    unavailable = false;
    await vi.waitFor(() => expect(button("Réessayer")).toBeEnabled(), { timeout: 3000 });
    await act(async () => button("Réessayer")!.click());
    // The unresolved receipt stays visible even while the queue is in error.
    // Wait for the reloaded row itself before checking its decision lock.
    await vi.waitFor(() => {
      expect(button("Examiner la demande")).toBeDisabled();
      expect(button("Relire la décision")).toBeEnabled();
    }, { timeout: 3000 });
    expect(button(confirmLabel)).toBeUndefined();
    expect(host).not.toHaveTextContent(pendingRow.email);
    expect(host).not.toHaveTextContent("La fiche a été attribuée");
    expect(requests()).toEqual([["GET", queuePath], ["POST", approvePath], ["GET", detailPath], ["GET", queuePath], ["GET", queuePath]]);
  });

  it.each([
    { decision: "approve" as const, failure: 503 },
    { decision: "approve" as const, failure: 408 },
    { decision: "reject" as const, failure: "réseau" },
    { decision: "reject" as const, failure: "reçu vide" },
  ])("confirme $decision seulement par le reçu exact après $failure, puis relit la file", async ({ decision, failure }) => {
    let pending = true;
    const approve = decision === "approve";
    const requests = await openApproval({
      queue: () => Response.json(pending ? [pendingRow] : []),
      post: () => {
        pending = false;
        if (typeof failure === "number") return Response.json({ error: "Réponse perdue" }, { status: failure });
        if (failure === "réseau") throw new TypeError("Réponse perdue");
        return new Response(null, { status: 204 });
      },
      detail: () => Response.json(approve ? approvedDetail : {
        ...approvedDetail, status: "rejected", attributionConfirmed: false,
      }),
    }, decision);
    await act(async () => button(approve ? confirmLabel : rejectLabel)!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent(approve
      ? "Demande approuvée. La fiche a été attribuée." : "Demande refusée."));
    await vi.waitFor(() => expect(host).toHaveTextContent("Aucune demande en attente."));
    expect(host).not.toHaveTextContent(unconfirmed);
    expect(requests()).toEqual([
      ["GET", queuePath], ["POST", approve ? approvePath : rejectPath], ["GET", detailPath], ["GET", queuePath],
    ]);
  });

  it.each([200, 503])("distingue une approbation confirmée de l’attribution actuelle après transfert (POST %s)", async status => {
    const requests = await openApproval({
      queue: () => Response.json([pendingRow]),
      post: () => status === 200 ? Response.json({ status: "approved" }) : Response.json({ error: "Réponse perdue" }, { status }),
      detail: () => Response.json({ ...approvedDetail, attributionConfirmed: false }),
    });
    await act(async () => button(confirmLabel)!.click());
    await vi.waitFor(() => expect(host.querySelector('[role="status"]')).toHaveTextContent(
      "Demande approuvée. L’attribution actuelle n’est pas confirmée par ce reçu."));
    expect(host).not.toHaveTextContent(unconfirmed);
    expect(host).not.toHaveTextContent("La fiche a été attribuée");
    expect(button("Examiner la demande")).toBeUndefined();
    expect(requests()).toEqual([["GET", queuePath], ["POST", approvePath], ["GET", detailPath], ["GET", queuePath]]);
  });

  it.each([
    { ...approvedDetail, id: placeId },
    { ...approvedDetail, decidedByViewer: false },
    { ...approvedDetail, attributionConfirmed: "false" },
    { ...approvedDetail, status: "superseded" },
    { ...approvedDetail, status: "rejected" },
    { ...approvedDetail, status: "pending" },
  ])("ne confirme pas une attribution ambiguë avec un autre reçu (%j)", async detail => {
    const requests = await openApproval({
      queue: () => Response.json([pendingRow]),
      post: () => Response.json({ error: "Réponse perdue" }, { status: 503 }),
      detail: () => Response.json(detail),
    });
    await act(async () => button(confirmLabel)!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent(unconfirmed));
    expect(host).not.toHaveTextContent("La fiche a été attribuée");
    expect(host).not.toHaveTextContent("Demande refusée.");
    expect(requests().slice(0, 3)).toEqual([["GET", queuePath], ["POST", approvePath], ["GET", detailPath]]);
    expect(requests().filter(([method]) => method === "POST")).toHaveLength(1);
    expect(button(confirmLabel)?.disabled ?? true).toBe(true);
  });

  it.each(["approve", "reject"] as const)(
    "garde la décision %s en vérification tant que le reçu exact est encore en attente", async decision => {
      let pending = true;
      const approving = decision === "approve";
      const action = approving ? approvePath : rejectPath;
      const confirm = approving ? confirmLabel : rejectLabel;
      const requests = await openApproval({
        queue: () => Response.json(pending ? [pendingRow] : []),
        post: () => Response.json({ error: "Reçu perdu" }, { status: 503 }),
        detail: () => Response.json(pending
          ? { id: claimId, status: "pending", decidedByViewer: false, attributionConfirmed: false }
          : { ...approvedDetail, status: approving ? "approved" : "rejected", attributionConfirmed: approving }),
      }, decision);
      await act(async () => button(confirm)!.click());
      await vi.waitFor(() => expect(button(retryDecision)).toBeEnabled());
      expect(host).toHaveTextContent(unconfirmed);
      expect(button("Examiner la demande")).toBeDisabled();
      expect(button(confirm)).toBeUndefined();
      expect(requests()).toEqual([["GET", queuePath], ["POST", action], ["GET", detailPath], ["GET", queuePath]]);

      await act(async () => button(retryDecision)!.click());
      await vi.waitFor(() => expect(button(retryDecision)).toBeEnabled());
      expect(button("Examiner la demande")).toBeDisabled();
      expect(host).not.toHaveTextContent(approving ? "La fiche a été attribuée." : "Demande refusée.");

      pending = false;
      await act(async () => button(retryDecision)!.click());
      await vi.waitFor(() => expect(host).toHaveTextContent(
        approving ? "Demande approuvée. La fiche a été attribuée." : "Demande refusée.",
      ));
      expect(button(retryDecision)).toBeUndefined();
      expect(host).not.toHaveTextContent(unconfirmed);
      expect(requests()).toEqual([
        ["GET", queuePath], ["POST", action], ["GET", detailPath], ["GET", queuePath],
        ["GET", detailPath], ["GET", queuePath], ["GET", detailPath], ["GET", queuePath],
      ]);
    },
  );

  it.each(["503", "JSON invalide", "données incomplètes"])(
    "n’autorise que la même relecture si le reçu reste indisponible (%s)", async failure => {
      let pending = true;
      let resolveRetry!: (response: Response) => void;
      const waiting = new Promise<Response>(resolve => { resolveRetry = resolve; });
      let firstRead = true;
      const requests = await openApproval({
        queue: () => Response.json(pending ? [pendingRow] : []),
        post: () => {
          pending = false;
          return Response.json({ error: "Réponse perdue" }, { status: 503 });
        },
        detail: () => {
          if (!firstRead) return waiting;
          firstRead = false;
          if (failure === "JSON invalide") return new Response("texte", { status: 200 });
          if (failure === "données incomplètes") return Response.json({ status: "approved", id: claimId });
          return Response.json({ error: "Lecture indisponible" }, { status: 503 });
        },
      });
      await act(async () => button(confirmLabel)!.click());
      await vi.waitFor(() => expect(button(retryDecision)).toBeEnabled());
      expect(host).toHaveTextContent(unconfirmed);
      expect(button(confirmLabel)?.disabled ?? true).toBe(true);
      expect(requests()).toEqual([["GET", queuePath], ["POST", approvePath], ["GET", detailPath], ["GET", queuePath]]);

      const retry = button(retryDecision)!;
      await act(async () => { retry.click(); retry.click(); });
      expect(button(confirmLabel)?.disabled ?? true).toBe(true);
      expect(requests()).toEqual([
        ["GET", queuePath], ["POST", approvePath], ["GET", detailPath], ["GET", queuePath], ["GET", detailPath],
      ]);
      await act(async () => resolveRetry(Response.json(approvedDetail)));
      await vi.waitFor(() => expect(host).toHaveTextContent("Demande approuvée. La fiche a été attribuée."));
      expect(requests()).toEqual([
        ["GET", queuePath], ["POST", approvePath], ["GET", detailPath], ["GET", queuePath], ["GET", detailPath], ["GET", queuePath],
      ]);
    },
  );

  it.each([
    { code: 401, message: "Connexion requise" },
    { code: 403, message: "Accès administrateur requis" },
    { code: 409, message: "Session modifiée" },
  ])("ferme le dossier sur un refus de décision HTTP $code et ne reprend que la lecture après vérification", async ({ code, message }) => {
    let identities = 0;
    const requests = await openApproval({
      identity: () => { identities++; return Response.json({ ...viewer, roles: ["admin"] }); },
      queue: () => Response.json([pendingRow]),
      post: () => Response.json({ error: message }, { status: code }),
    });
    await act(async () => button(confirmLabel)!.click());
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent(message));
    expect(host).not.toHaveTextContent(unconfirmed);
    expect(host).not.toHaveTextContent(pendingRow.email);
    expect(host).not.toHaveTextContent(pendingRow.message);
    expect(host.querySelector('input[type="checkbox"]')).toBeNull();
    expect(button(confirmLabel)).toBeUndefined();
    expect(identities).toBe(1);
    expect(requests()).toEqual([["GET", queuePath], ["POST", approvePath]]);
    await act(async () => button("Vérifier ma connexion")!.click());
    await vi.waitFor(() => expect(button("Examiner la demande")).toBeEnabled());
    expect(identities).toBe(2);
    await act(async () => button("Examiner la demande")!.click());
    expect(button(confirmLabel)).toBeDisabled();
    expect(requests()).toEqual([["GET", queuePath], ["POST", approvePath], ["GET", queuePath]]);
  });

  it("préserve le conflit 409 explicite et ne relit que la file", async () => {
    const requests = await openApproval({
      queue: () => Response.json([pendingRow]),
      post: () => Response.json({ error: "La demande n’est plus disponible" }, { status: 409 }),
    });
    await act(async () => button(confirmLabel)!.click());
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("La demande n’est plus disponible"));
    expect(host).not.toHaveTextContent(unconfirmed);
    expect(host).not.toHaveTextContent("La fiche a été attribuée");
    expect(host.querySelector('input[type="checkbox"]')).not.toBeChecked();
    expect(button(confirmLabel)).toBeDisabled();
    expect(requests()).toEqual([["GET", queuePath], ["POST", approvePath], ["GET", queuePath]]);
  });

  it("n’émet qu’un seul POST pour deux clics de confirmation rapprochés", async () => {
    let finish!: (reply: Response) => void;
    let pending = true;
    const delayed = new Promise<Response>(resolve => { finish = resolve; });
    const requests = await openApproval({
      queue: () => Response.json(pending ? [pendingRow] : []),
      post: () => delayed,
      detail: () => Response.json(approvedDetail),
    });
    const control = button(confirmLabel)!;
    await act(async () => { control.click(); control.click(); });
    expect(requests()).toEqual([["GET", queuePath], ["POST", approvePath]]);
    expect(button(confirmLabel)).toBeDisabled();
    pending = false;
    await act(async () => finish(Response.json({ status: "approved" })));
    await vi.waitFor(() => expect(host).toHaveTextContent("La fiche a été attribuée"));
    expect(requests()).toEqual([["GET", queuePath], ["POST", approvePath], ["GET", detailPath], ["GET", queuePath]]);
  });

  it.each([
    { decision: "approve", label: "Confirmer l’attribution", message: "Demande approuvée" },
    { decision: "reject", label: "Confirmer le refus", message: "Demande refusée" },
  ])("requires explicit review and confirmation before $decision", async ({ decision, label, message }) => {
    let pending = true;
    const row = { id: claimId, placeId, placeName: "Restaurant Pilote", ...claimContact, createdAt: "2026-11-30T12:00:00Z" };
    const action = api + "console/claims/" + claimId + "/" + decision + account;
    const request = vi.fn(async (url: string, options?: RequestInit) => {
      if (url === api + "me") return Response.json({ ...viewer, roles: ["admin"] });
      if (url === overviewPath) return Response.json({ places: 1, accounts: 1, media: 0, database: "PostgreSQL" });
      if (url === "/qmaps-release.json") return Response.json({ sha: "a".repeat(40) });
      if (["console/listing-reports" + account, "console/photo-reports" + account, "console/closures" + account].some(route => url === api + route)) return Response.json([]);
      if (url === api + "console/claims" + account) return Response.json(pending ? [row] : []);
      if (url === detailPath && options?.method === "GET") return Response.json(decision === "approve" ? approvedDetail : {
        ...approvedDetail, status: "rejected", attributionConfirmed: false,
      });
      if (url === action && options?.method === "POST") {
        expect(JSON.parse(String(options.body))).toEqual({ confirmed: true });
        pending = false;
        return Response.json({ status: decision === "approve" ? "approved" : "rejected" });
      }
      throw new Error("Unexpected console claim route");
    });
    vi.stubGlobal("fetch", request);
    await open("/console");
    await vi.waitFor(() => expect(button("Examiner la demande")).toBeEnabled());
    expect(host.textContent).not.toContain(claimContact.email);
    await act(async () => button("Examiner la demande")!.click());
    expect(host).toHaveTextContent(claimContact.email);
    expect(host).toHaveTextContent(claimContact.message);
    if (decision === "reject") await act(async () => button("Refuser")!.click());
    expect(button(label)).toBeDisabled();
    expect(request.mock.calls.some(([, options]) => options?.method === "POST")).toBe(false);
    await act(async () => host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    expect(button(label)).toBeEnabled();
    await act(async () => button(label)!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent(message));
    await vi.waitFor(() => expect(host).toHaveTextContent("Aucune demande en attente"));
    expect(host.textContent).not.toContain(claimContact.email);
    expect(request.mock.calls.filter(([, options]) => options?.method === "POST").map(([url]) => url)).toEqual([action]);
    expect(host.querySelector('a[href^="/admin"]')).toBeNull();
  });

  it.each([
    { decision: "approve", returned: "pending" },
    { decision: "approve", returned: "rejected" },
    { decision: "reject", returned: "approved" },
    { decision: "approve", returned: null },
  ])("does not announce $decision when the server confirms $returned instead", async ({ decision, returned }) => {
    const row = { id: claimId, placeId, placeName: "Restaurant Pilote", ...claimContact, createdAt: "2026-11-30T12:00:00Z" };
    const queue = api + "console/claims" + account;
    const action = api + "console/claims/" + claimId + "/" + decision + account;
    const request = vi.fn(async (url: string, options?: RequestInit) => {
      if (url === api + "me") return Response.json({ ...viewer, roles: ["admin"] });
      if (url === overviewPath) return Response.json({ places: 1, accounts: 1, media: 0, database: "PostgreSQL" });
      if (url === "/qmaps-release.json") return Response.json({ sha: "a".repeat(40) });
      if (url === "/api/v1/release") return Response.json({ service: "QMAPS", component: "api", sha: "b".repeat(40) });
      if (["console/listing-reports" + account, "console/photo-reports" + account, "console/closures" + account].some(route => url === api + route)) return Response.json([]);
      if (url === queue && options?.method === "GET") return Response.json([row]);
      if (url === detailPath && options?.method === "GET") return Response.json({ error: "Introuvable" }, { status: 404 });
      if (url === action && options?.method === "POST") return returned === null
        ? new Response(null, { status: 204 }) : Response.json({ status: returned });
      throw new Error("Unexpected console claim route");
    });
    vi.stubGlobal("fetch", request);
    await open("/console");
    await vi.waitFor(() => expect(button("Examiner la demande")).toBeEnabled());
    await act(async () => button("Examiner la demande")!.click());
    if (decision === "reject") await act(async () => button("Refuser")!.click());
    const confirmation = decision === "approve" ? "Confirmer l’attribution" : "Confirmer le refus";
    await act(async () => host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    await act(async () => button(confirmation)!.click());
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Le serveur n’a pas confirmé cette décision."));
    await vi.waitFor(() => expect(request.mock.calls.filter(([url, options]) => url === queue && options?.method === "GET")).toHaveLength(2));
    // The GET can be recorded before React completes the read-only retry UI.
    await vi.waitFor(() => {
      expect(button("Examiner la demande")).toBeDisabled();
      expect(button("Relire la décision")).toBeEnabled();
    }, { timeout: 3000 });
    expect(host).not.toHaveTextContent("La fiche a été attribuée");
    expect(host).not.toHaveTextContent("Demande refusée.");
    expect(host).toHaveTextContent(row.placeName);
    expect(button(confirmation)).toBeUndefined();
    expect(request.mock.calls.filter(([url, options]) => url === detailPath && options?.method === "GET")).toHaveLength(1);
    expect(request.mock.calls.filter(([, options]) => options?.method === "POST").map(([url]) => url)).toEqual([action]);
  });
});
