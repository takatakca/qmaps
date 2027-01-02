import { QueryClient, QueryClientProvider, notifyManager } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OwnedClaim, OwnedClaimDraftScope, OwnedUnavailableClaimHistory } from "@/components/account/OwnedClaims";
import OwnClaimHistory from "@/components/account/OwnClaimHistory";

const viewer = "58afa001-0000-4000-8000-000000000001";
const place = { id: "58afa001-0000-4000-8000-000000000002", name: "Commerce de recette", city: "Montréal" };
const claimId = "58afa001-0000-4000-8000-000000000003";
const other = "58afa001-0000-4000-8000-000000000004";
const api = "/api/v1/browser/";
const claim = api + `places/${place.id}/claim?account=${viewer}`;
const exact = api + `places/${place.id}/claim/withdrawals/${claimId}?account=${viewer}`;
const receipt = { account: viewer, placeId: place.id, claimId, status: "withdrawn" };
const pending = { status: "pending", claimId };
const optedOut = { status: "rejected", reason: "withdrawn" };
const begin = "Retirer ma demande";
const confirm = "Confirmer le retrait";
const recovery = "Vérifier le retrait";
const positive = "Votre demande de gestion a été retirée.";
const failed = (status: number, error: string) => Response.json({ error }, { status });
let root: Root;
let host: HTMLDivElement;
let cache: QueryClient;
const button = (label: string) => [...host.querySelectorAll("button")].find(item => item.textContent?.trim() === label);

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  notifyManager.setNotifyFunction(callback => { act(callback); });
});
afterEach(() => {
  act(() => root.unmount()); cache.clear(); host.remove();
  notifyManager.setNotifyFunction(callback => { callback(); }); vi.unstubAllGlobals();
});
function requestWith(handler: (path: string, method: string, options: RequestInit) => Response | Promise<Response>) {
  const request = vi.fn(async (path: string, options: RequestInit) => {
    const method = options.method ?? "GET";
    if (path === exact && method === "POST") expect(JSON.parse(String(options.body))).toEqual({ confirmed: true });
    if (path === api + `places/${place.id}?account=${viewer}`) return Response.json({ ...place, claimable: true });
    return handler(path, method, options);
  });
  vi.stubGlobal("fetch", request);
  return request;
}
async function mount(surface: "detail" | "history" | "hidden" = "detail", userId = viewer, listing = place) {
  await act(async () => root.render(<QueryClientProvider client={cache}><MemoryRouter
    future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <OwnedClaimDraftScope>{surface === "history" ? <OwnClaimHistory viewer={viewer} available onVerifySession={vi.fn()} />
      : surface === "hidden" ? <OwnedUnavailableClaimHistory userId={userId} placeId={listing.id}
          unavailable={<p>Fiche introuvable.</p>} onVerifySession={vi.fn()} />
      : <OwnedClaim userId={userId} place={listing} onVerifySession={vi.fn()} />}</OwnedClaimDraftScope>
  </MemoryRouter></QueryClientProvider>));
}
async function click(label: string) {
  await vi.waitFor(() => expect(button(label)).toBeEnabled());
  await act(async () => button(label)!.click());
}

describe("independent claim withdrawal", () => {
  it.each([{ status: "pending" }, { status: "pending", claimId: "unconfirmed" }, { status: "pending", claimId: claimId + "\n" }])("does not offer withdrawal without its exact pending ID (%j)", async response => {
    const request = requestWith(() => Response.json(response));
    await mount();
    await vi.waitFor(() => expect(host).toHaveTextContent("Votre demande est en cours de vérification."));
    expect(button(begin)).toBeUndefined();
    expect(request.mock.calls.map(([path]) => path)).toEqual([claim]);
  });
  it("sends once after confirmation and distinguishes a withdrawal from a refusal", async () => {
    let withdrawn = false;
    const request = requestWith((path, method) => {
      if (path === claim) return Response.json(withdrawn ? optedOut : pending);
      if (path === exact && method === "POST") { withdrawn = true; return Response.json(receipt); }
      throw new Error("Unexpected request");
    });
    await mount();
    await click(begin);
    expect(request.mock.calls.map(([path]) => path)).toEqual([claim]);
    await click("Garder ma demande");
    expect(button(confirm)).toBeUndefined();
    await click(begin);
    await act(async () => { button(confirm)!.click(); button(confirm)!.click(); });
    await vi.waitFor(() => expect(host).toHaveTextContent(positive));
    expect(host).not.toHaveTextContent("Votre demande n’a pas été approuvée.");
    expect(button(begin)).toBeUndefined();
    expect(request.mock.calls.filter(([path]) => path === exact).map(([, options]) => options.method)).toEqual(["POST"]);
  });
  it("does not acknowledge an unrelated, missing or still-pending receipt, and only rereads", async () => {
    let reads = 0;
    const request = requestWith((path, method) => {
      if (path === claim) return Response.json(reads < 3 ? pending : optedOut);
      if (path === exact && method === "POST") return Response.json({ ...receipt, claimId: other });
      if (path === exact) return ++reads === 1 ? failed(404, "Introuvable") : Response.json(reads === 2 ? { ...receipt, status: "pending" } : receipt);
      throw new Error("Unexpected request");
    });
    await mount(); await click(begin); await click(confirm);
    await vi.waitFor(() => expect(button(recovery)).toBeEnabled());
    expect(host).not.toHaveTextContent(positive);
    expect(button(begin)).toBeUndefined();
    await click(recovery);
    expect(host).not.toHaveTextContent(positive);
    expect(button(begin)).toBeUndefined();
    await click(recovery);
    await vi.waitFor(() => expect(host).toHaveTextContent(positive));
    expect(request.mock.calls.filter(([path]) => path === exact).map(([, options]) => options.method)).toEqual(["POST", "GET", "GET", "GET"]);
  });
  describe.each(["detail", "hidden"] as const)("confirmed withdrawal on %s", surface => {
    const confirmed = "Le reçu confirme le retrait de votre demande.";
    const another = "La demande en attente est une autre demande.";
    const retry = surface === "detail" ? "Réessayer" : "Réessayer le suivi";
    async function recover(current: () => Response) {
      let reads = 0;
      const request = requestWith((path, method) => {
        if (path === claim) return reads < 2 ? Response.json(pending) : current();
        if (path === exact && method === "POST") throw new TypeError("Réponse perdue");
        if (path === exact && method === "GET") return ++reads === 1 ? failed(404, "Introuvable") : Response.json(receipt);
        return Response.json({ status: "none" });
      });
      await mount(surface); await click(begin); await click(confirm);
      await vi.waitFor(() => expect(button(recovery)).toBeEnabled());
      expect(host).not.toHaveTextContent(confirmed);
      await click(recovery);
      expect(request.mock.calls.filter(([path]) => path === exact).map(([, options]) => options.method))
        .toEqual(["POST", "GET", "GET"]);
      return request;
    }
    it("distinguishes a later pending claim after a failed refresh, without another POST", async () => {
      let available = false;
      const request = await recover(() => available ? Response.json({ ...pending, claimId: other }) : failed(503, "Indisponible"));
      await vi.waitFor(() => expect(button(retry)).toBeEnabled());
      expect(host).toHaveTextContent(confirmed);
      expect(button(begin)).toBeUndefined();
      available = true;
      await click(retry);
      await vi.waitFor(() => expect(button(begin)).toBeEnabled());
      expect(host).toHaveTextContent(confirmed);
      expect(host).toHaveTextContent(another);
      expect(button(confirm)).toBeUndefined();
      expect(request.mock.calls.filter(([, options]) => options.method === "POST")).toHaveLength(1);
      await click(begin);
      expect(button(confirm)).toBeEnabled();
      await click("Garder ma demande");
      expect(request.mock.calls.filter(([, options]) => options.method === "POST")).toHaveLength(1);
      await mount(surface, other);
      expect(host).not.toHaveTextContent(confirmed);
    });
    it("separates a new approval and clears the receipt when the listing changes", async () => {
      await recover(() => Response.json({ status: "approved", managementAvailable: false }));
      await vi.waitFor(() => expect(host).toHaveTextContent("Votre demande a été approuvée."));
      expect(host).toHaveTextContent(confirmed);
      expect(host).not.toHaveTextContent("Gérer cette fiche");
      expect(button(begin)).toBeUndefined();
      await mount(surface, viewer, { ...place, id: other });
      expect(host).not.toHaveTextContent(confirmed);
    });
    it("keeps the exact confirmation when a legacy status omits the reason", async () => {
      await recover(() => Response.json({ status: "rejected" }));
      await vi.waitFor(() => expect(host).toHaveTextContent(confirmed));
      expect(host).not.toHaveTextContent(another);
      expect(button(begin)).toBeUndefined();
    });
    it.each(["conflict", "approved", "rejected", "superseded"])(
      "keeps an already decided claim closed after a stale read (%s)", async outcome => {
        let stale = true;
        const request = requestWith((path, method) => {
          if (path === claim) return Response.json(stale ? pending : { ...pending, claimId: other });
          if (path === exact && method === "POST") {
            if (outcome === "conflict") return failed(409, "La demande n’est plus en attente");
            throw new TypeError("Réponse perdue");
          }
          if (path === exact) return Response.json({ ...receipt, status: outcome });
          throw new Error("Unexpected request");
        });
        await mount(surface); await click(begin); await click(confirm);
        await vi.waitFor(() => expect(host).toHaveTextContent("Impossible de confirmer le statut actuel."));
        expect(button(begin)).toBeUndefined();
        expect(button(confirm)).toBeUndefined();
        expect(host).not.toHaveTextContent(confirmed);
        expect(host).not.toHaveTextContent("Gérer cette fiche");
        await mount(surface === "detail" ? "hidden" : "detail");
        await mount(surface);
        await vi.waitFor(() => expect(host).toHaveTextContent("Impossible de confirmer le statut actuel."));
        expect(button(begin)).toBeUndefined();
        expect(button(confirm)).toBeUndefined();
        expect(host).not.toHaveTextContent(confirmed);
        stale = false;
        await click(surface === "detail" ? "Actualiser le statut" : "Réessayer le suivi");
        await vi.waitFor(() => expect(button(begin)).toBeEnabled());
        expect(host).not.toHaveTextContent(confirmed);
        expect(button(confirm)).toBeUndefined();
        expect(request.mock.calls.filter(([path]) => path === exact).map(([, opts]) => opts.method))
          .toEqual(outcome === "conflict" ? ["POST"] : ["POST", "GET"]);
        expect(request.mock.calls.filter(([, opts]) => opts.method === "POST")).toHaveLength(1);
      },
    );
    it("never offers to withdraw the confirmed ID again from a stale read", async () => {
      let stale = true;
      await recover(() => Response.json(stale ? pending : optedOut));
      await vi.waitFor(() => expect(host).toHaveTextContent("Impossible de confirmer le statut actuel."));
      expect(host).toHaveTextContent(confirmed);
      expect(button(begin)).toBeUndefined();
      expect(host).not.toHaveTextContent(another);
      expect(host.querySelector("form")).toBeNull();
      await mount(surface === "detail" ? "hidden" : "detail");
      await mount(surface);
      await vi.waitFor(() => expect(host).toHaveTextContent("Impossible de confirmer le statut actuel."));
      expect(button(begin)).toBeUndefined();
      expect(button(confirm)).toBeUndefined();
      expect(host).toHaveTextContent(confirmed);
      stale = false;
      await click(surface === "detail" ? "Actualiser le statut" : retry);
      await vi.waitFor(() => expect(host).toHaveTextContent(positive));
      expect(host).not.toHaveTextContent(confirmed);
    });
    it("keeps each closed ID scoped to its account and listing", async () => {
      let current = claimId;
      const request = requestWith((path, method) => {
        if (method === "POST" && path === exact) return Response.json(receipt);
        if (method === "POST" && path === exact.replace(claimId, other)) return failed(409, "La demande n’est plus en attente");
        return Response.json({ ...pending, claimId: current });
      });
      const refresh = surface === "detail" ? "Actualiser le statut" : retry;
      await mount(surface); await click(begin); await click(confirm);
      await vi.waitFor(() => expect(button(refresh)).toBeEnabled());
      expect(host).toHaveTextContent(confirmed);
      current = other;
      await click(refresh); await click(begin); await click(confirm);
      await vi.waitFor(() => expect(host).toHaveTextContent("Impossible de confirmer le statut actuel."));
      expect(host).not.toHaveTextContent(confirmed);
      current = claimId;
      await mount(surface, other);
      await vi.waitFor(() => expect(button(begin)).toBeEnabled());
      expect(host).not.toHaveTextContent(confirmed);
      await mount(surface, viewer, { ...place, id: other });
      await vi.waitFor(() => expect(button(begin)).toBeEnabled());
      expect(host).not.toHaveTextContent(confirmed);
      await mount(surface);
      await vi.waitFor(() => expect(host).toHaveTextContent(confirmed));
      expect(button(begin)).toBeUndefined();
      expect(request.mock.calls.filter(([, opts]) => opts.method === "POST").map(([path]) => path))
        .toEqual([exact, exact.replace(claimId, other)]);
    });
    it.each([401, 403])("hides the receipt on an access refusal (%s)", async status => {
      await recover(() => failed(status, "Accès refusé"));
      await vi.waitFor(() => expect(host).not.toHaveTextContent("Vérification de votre demande…"));
      expect(host).not.toHaveTextContent(confirmed);
      expect(host).not.toHaveTextContent(positive);
    });
    it("hides the receipt when the session changes", async () => {
      await recover(() => failed(409, "Session modifiée"));
      await vi.waitFor(() => expect(button("Vérifier ma connexion")).toBeEnabled());
      expect(host).not.toHaveTextContent(confirmed);
      expect(host).not.toHaveTextContent(positive);
    });
  });
  it("hides previous status and requires the original account before the private GET", async () => {
    let identityReads = 0;
    let withdrawn = false;
    const request = requestWith((path, method) => {
      if (path === claim) return Response.json(withdrawn ? optedOut : pending);
      if (path === api + "me") return Response.json({ id: ++identityReads === 1 ? other : viewer });
      if (path === exact && method === "POST") return failed(409, "Session modifiée");
      if (path === exact && method === "GET") { withdrawn = true; return Response.json(receipt); }
      throw new Error("Unexpected request");
    });
    const flow = () => request.mock.calls.map(([path, options]) => [path, options.method]);
    await mount(); await click(begin); await click(confirm);
    const verify = "Vérifier ma connexion";
    await vi.waitFor(() => expect(button(verify)).toBeEnabled());
    expect(host).not.toHaveTextContent("Votre demande est en cours de vérification.");
    await click(verify);
    expect(flow()).toEqual([[claim, "GET"], [exact, "POST"], [api + "me", "GET"]]);
    await click(verify);
    await vi.waitFor(() => expect(host).toHaveTextContent(positive));
    expect(flow().slice(0, 5)).toEqual([[claim, "GET"], [exact, "POST"], [api + "me", "GET"], [api + "me", "GET"], [exact, "GET"]]);
    expect(flow().filter(([, method]) => method === "POST")).toEqual([[exact, "POST"]]);
  });
  it.each([
    ["detail", 401, "Connexion requise"],
    ["hidden", 409, "Session modifiée"],
  ] as const)("restores explicit withdrawal on %s after a definitive %i and an exact pending receipt", async (surface, status, refusal) => {
    let account = other;
    let posts = 0;
    let receiptReads = 0;
    let withdrawn = false;
    const request = requestWith((path, method) => {
      if (path === claim) return Response.json(withdrawn ? optedOut : pending);
      if (path === api + "me") return Response.json({ id: account });
      if (path === exact && method === "POST") {
        if (++posts === 1) return failed(status, refusal);
        withdrawn = true;
        return Response.json(receipt);
      }
      if (path === exact && method === "GET") {
        const current = { ...receipt, status: "pending" };
        return Response.json(++receiptReads === 1 ? { ...current, claimId: other } : current);
      }
      throw new Error("Unexpected request");
    });
    const withdrawalMethods = () => request.mock.calls.filter(([path]) => path === exact).map(([, options]) => options.method);
    await mount(surface); await click(begin); await click(confirm);
    const verify = "Vérifier ma connexion";
    await click(verify);
    expect(withdrawalMethods()).toEqual(["POST"]);
    expect(button(begin)).toBeUndefined();
    account = viewer;
    await click(verify);
    await vi.waitFor(() => expect(button(recovery)).toBeEnabled());
    expect(button(begin)).toBeUndefined();
    await click(recovery);
    await vi.waitFor(() => expect(button(begin)).toBeEnabled());
    expect(host).not.toHaveTextContent(positive);
    expect(withdrawalMethods()).toEqual(["POST", "GET", "GET"]);
    await click(begin);
    expect(withdrawalMethods()).toEqual(["POST", "GET", "GET"]);
    await click(confirm);
    await vi.waitFor(() => expect(host).toHaveTextContent(positive));
    expect(withdrawalMethods()).toEqual(["POST", "GET", "GET", "POST"]);
  });
  it("keeps an uncertain POST locked when only its receipt GET was refused", async () => {
    let reads = 0;
    const request = requestWith((path, method) => {
      if (path === claim) return Response.json(pending);
      if (path === api + "me") return Response.json({ id: viewer });
      if (path === exact && method === "POST") return failed(503, "Indisponible");
      if (path === exact && method === "GET") return ++reads === 1
        ? failed(401, "Connexion requise")
        : Response.json({ ...receipt, status: "pending" });
      throw new Error("Unexpected request");
    });
    await mount(); await click(begin); await click(confirm);
    await click("Vérifier ma connexion");
    await vi.waitFor(() => expect(button(recovery)).toBeEnabled());
    expect(button(begin)).toBeUndefined();
    expect(host).not.toHaveTextContent(positive);
    expect(request.mock.calls.filter(([path]) => path === exact).map(([, options]) => options.method)).toEqual(["POST", "GET", "GET"]);
  });
  it("does not attribute a competing approval to a withdrawal", async () => {
    let processed = false;
    requestWith((path, method) => {
      if (path === claim) return Response.json(processed ? { status: "approved", managementAvailable: false } : pending);
      if (path === exact && method === "POST") { processed = true; return failed(409, "La demande n’est plus en attente"); }
      throw new Error("Unexpected request");
    });
    await mount(); await click(begin); await click(confirm);
    await vi.waitFor(() => expect(host).toHaveTextContent("Votre demande a été approuvée."));
    expect(host).not.toHaveTextContent(positive);
    expect(button(begin)).toBeUndefined();
  });
  it("uses a different read deadline after the one POST times out", async () => {
    let withdrawn = false;
    const request = requestWith((path, method, options) => {
      if (path === claim) return Response.json(withdrawn ? optedOut : pending);
      if (path === exact && method === "POST") return new Promise((_resolve, reject) => {
        options.signal!.addEventListener("abort", () => reject(new DOMException("Timeout", "AbortError")), { once: true });
      });
      if (path === exact) {
        expect(options.signal?.aborted).toBe(false);
        withdrawn = true; return Response.json(receipt);
      }
      throw new Error("Unexpected request");
    });
    await mount(); await click(begin);
    vi.useFakeTimers();
    try {
      await act(async () => button(confirm)!.click());
      await act(async () => vi.advanceTimersByTimeAsync(9_000));
    } finally { vi.useRealTimers(); }
    await vi.waitFor(() => expect(host).toHaveTextContent(positive));
    expect(request.mock.calls.filter(([path]) => path === exact).map(([, options]) => options.method)).toEqual(["POST", "GET"]);
  });
  it.each(["POST", "GET"] as const)("recovers when a withdrawal %s response is still suspended after abort", async stalled => {
    let withdrawn = false;
    let receiptReads = 0;
    let heldSignal: AbortSignal | null | undefined;
    const hold = (signal: RequestInit["signal"]) => {
      heldSignal = signal;
      return new Promise<Response>(() => {});
    };
    const request = requestWith((path, method, options) => {
      if (path === claim) return Response.json(withdrawn ? optedOut : pending);
      if (path === exact && method === "POST") {
        withdrawn = true;
        return stalled === "POST" ? hold(options.signal) : failed(503, "Indisponible");
      }
      if (path === exact && method === "GET") {
        if (++receiptReads === 1 && stalled === "GET") return hold(options.signal);
        expect(options.signal?.aborted).toBe(false);
        return Response.json(receipt);
      }
      throw new Error("Unexpected withdrawal request");
    });
    await mount();
    await click(begin);

    vi.useFakeTimers();
    try {
      await act(async () => button(confirm)!.click());
      await act(async () => vi.advanceTimersByTimeAsync(8_900));
      expect(button(recovery)).toBeDisabled();
      await act(async () => vi.advanceTimersByTimeAsync(200));
      if (stalled === "GET") {
        expect(button(recovery)).toBeEnabled();
        expect(host).not.toHaveTextContent(positive);
        await act(async () => button(recovery)!.click());
      }
      expect(host).toHaveTextContent(positive);
      expect(heldSignal?.aborted).toBe(true);
      expect(request.mock.calls.filter(([path]) => path === exact).map(([, options]) => options.method)).toEqual(
        stalled === "POST" ? ["POST", "GET"] : ["POST", "GET", "GET"],
      );
    } finally { vi.useRealTimers(); }
  });

  it("permits another session check after its response stalls, before reading the pending receipt", async () => {
    const verify = "Vérifier ma connexion";
    let identityReads = 0;
    const request = requestWith((path, method) => {
      if (path === claim) return Response.json(pending);
      if (path === exact && method === "POST") return failed(401, "Connexion requise");
      if (path === api + "me") return ++identityReads === 1 ? new Promise<Response>(() => {}) : Response.json({ id: viewer });
      if (path === exact && method === "GET") return Response.json({ ...receipt, status: "pending" });
      throw new Error("Unexpected withdrawal request");
    });
    await mount(); await click(begin); await click(confirm);
    await vi.waitFor(() => expect(button(verify)).toBeEnabled());
    const flow = () => request.mock.calls.map(([path, options]) => [path, options.method]);
    vi.useFakeTimers();
    try {
      await act(async () => button(verify)!.click());
      await act(async () => vi.advanceTimersByTimeAsync(9_100));
      expect(button(verify)).toBeEnabled();
      expect(host).toHaveTextContent("Impossible de vérifier la connexion.");
      expect(flow()).toEqual([[claim, "GET"], [exact, "POST"], [api + "me", "GET"]]);
    } finally { vi.useRealTimers(); }
    await click(verify);
    await vi.waitFor(() => expect(button(begin)).toBeEnabled());
    expect(host).not.toHaveTextContent(positive);
    expect(flow().slice(0, 5)).toEqual([[claim, "GET"], [exact, "POST"], [api + "me", "GET"], [api + "me", "GET"], [exact, "GET"]]);
    expect(flow().filter(([, method]) => method === "POST")).toEqual([[exact, "POST"]]);
  });

  it("withdraws a pending request from the private fallback without loading or exposing its hidden listing", async () => {
    let withdrawn = false;
    const request = requestWith((path, method) => {
      if (path === claim) return Response.json(withdrawn ? optedOut : pending);
      if (path === exact && method === "POST") { withdrawn = true; return Response.json(receipt); }
      throw new Error("Unexpected request");
    });
    await mount("hidden"); await click(begin); await click(confirm);
    await vi.waitFor(() => expect(host).toHaveTextContent(positive));
    expect(host).not.toHaveTextContent(place.name);
    expect(host.querySelector('a[href*="/business"], form')).toBeNull();
    expect(request.mock.calls.map(([path]) => path).every(path => path === claim || path === exact)).toBe(true);
  });
  it("labels a voluntary withdrawal in the private list and detail", async () => {
    requestWith(path => path === claim ? Response.json(optedOut) : Response.json({ items: [{
      ...optedOut, placeId: place.id, name: place.name, createdAt: "2026-12-10T09:30:00Z",
    }], nextAfter: null }));
    await mount();
    await vi.waitFor(() => expect(host).toHaveTextContent(positive));
    expect(host).not.toHaveTextContent("Votre demande n’a pas été approuvée.");
    await mount("history");
    await vi.waitFor(() => expect(host).toHaveTextContent("Retirée par vous"));
    expect(host).not.toHaveTextContent("Non approuvée");
  });
});
