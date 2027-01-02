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
    if (path === api + `places/${place.id}`) return Response.json({ ...place, claimable: true });
    return handler(path, method, options);
  });
  vi.stubGlobal("fetch", request);
  return request;
}
async function mount(surface: "detail" | "history" | "hidden" = "detail") {
  await act(async () => root.render(<QueryClientProvider client={cache}><MemoryRouter
    future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <OwnedClaimDraftScope>{surface === "history" ? <OwnClaimHistory viewer={viewer} available onVerifySession={vi.fn()} />
      : surface === "hidden" ? <OwnedUnavailableClaimHistory userId={viewer} placeId={place.id}
          unavailable={<p>Fiche introuvable.</p>} onVerifySession={vi.fn()} />
      : <OwnedClaim userId={viewer} place={place} onVerifySession={vi.fn()} />}</OwnedClaimDraftScope>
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
  const notAttempted = {
    code: "claim_withdrawal_not_attempted",
    error: "Retrait indisponible. Vérifiez la demande avant de confirmer à nouveau.",
  };

  const rolledBack = { ...notAttempted, code: "claim_withdrawal_rolled_back" };
  it.each([
    ["detail", notAttempted], ["hidden", notAttempted],
    ["detail", rolledBack], ["hidden", rolledBack],
  ] as const)("reopens %s only after refusal %j and its exact pending receipt", async (surface, refusal) => {
    let posts = 0, reads = 0;
    const request = requestWith((path, method) => {
      if (path === claim) return Response.json(posts === 2 ? optedOut : pending);
      if (path === exact && method === "POST") return ++posts === 1
        ? Response.json(refusal, { status: 503 }) : Response.json(receipt);
      if (path === exact && method === "GET") {
        if (++reads === 1) return failed(404, "Retrait des demandes indisponible");
        return Response.json({ ...receipt, status: "pending", account: reads === 2 ? other : viewer });
      }
      throw new Error("Unexpected request");
    });
    const methods = () => request.mock.calls.filter(([path]) => path === exact).map(([, options]) => options.method);
    await mount(surface); await click(begin); await click(confirm);
    await vi.waitFor(() => expect(host).toHaveTextContent(notAttempted.error));
    expect(methods()).toEqual(["POST"]);
    for (let i = 0; i < 2; i++) {
      await click(recovery);
      expect(button(begin)).toBeUndefined();
      expect(button(confirm)).toBeUndefined();
    }
    await click(recovery);
    await click(begin);
    expect(methods()).toEqual(["POST", "GET", "GET", "GET"]);
    await click(confirm);
    await vi.waitFor(() => expect(host).toHaveTextContent(positive));
    expect(methods()).toEqual(["POST", "GET", "GET", "GET", "POST"]);
  });

  it.each([
    { error: notAttempted.error },
    { ...notAttempted, code: "claim_decision_not_attempted" },
    { ...notAttempted, status: "withdrawn" },
    { code: notAttempted.code },
    { ...rolledBack, extra: true },
    { ...rolledBack, code: "directory_preference_rolled_back" },
  ])("does not retry a withdrawal on an ambiguous 503 (%j)", async failure => {
    const request = requestWith((path, method) => {
      if (path === claim) return Response.json(pending);
      if (path === exact && method === "POST") return Response.json(failure, { status: 503 });
      if (path === exact) return Response.json({ ...receipt, status: "pending" });
      throw new Error("Unexpected request");
    });
    await mount(); await click(begin); await click(confirm); await click(recovery);
    expect(button(begin)).toBeUndefined();
    expect(request.mock.calls.filter(([path]) => path === exact).map(([, options]) => options.method))
      .toEqual(["POST", "GET", "GET"]);
  });

  it("honours an approval made between a refused withdrawal and the manual receipt check", async () => {
    let approved = false;
    const request = requestWith((path, method) => {
      if (path === claim) return Response.json(approved ? { status: "approved", managementAvailable: false } : pending);
      if (path === exact && method === "POST") return Response.json(notAttempted, { status: 503 });
      if (path === exact) return Response.json({ ...receipt, status: approved ? "approved" : "pending" });
      throw new Error("Unexpected request");
    });
    await mount(); await click(begin); await click(confirm);
    await vi.waitFor(() => expect(host).toHaveTextContent(notAttempted.error));
    approved = true;
    await click(recovery);
    await vi.waitFor(() => expect(host).toHaveTextContent("Votre demande a été approuvée."));
    expect(button(begin)).toBeUndefined();
    expect(host).not.toHaveTextContent(positive);
    expect(request.mock.calls.filter(([path]) => path === exact).map(([, options]) => options.method))
      .toEqual(["POST", "GET"]);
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
  it.each([
    { error: "La demande n’est plus en attente", code: "claim_submission_conflict" },
    { error: "La demande n’est plus en attente", code: "claim_withdrawal_conflict", status: "withdrawn" },
  ])("vérifie le reçu de retrait pour un 409 contradictoire ($code)", async body => {
    let resolved = false;
    const request = requestWith((path, method) => {
      if (path === claim) return Response.json(resolved ? optedOut : pending);
      if (path === exact && method === "POST") return Response.json(body, { status: 409 });
      if (path === exact && method === "GET") { resolved = true; return Response.json(receipt); }
      throw new Error("Requête inattendue");
    });
    await mount(); await click(begin); await click(confirm);
    await vi.waitFor(() => expect(host).toHaveTextContent(positive));
    expect(request.mock.calls.filter(([path]) => path === exact).map(([, options]) => options.method)).toEqual(["POST", "GET"]);
  });

  it.each([
    { error: "La demande n’est plus en attente" },
    { error: "Demande déjà traitée", code: "claim_withdrawal_conflict" },
  ])("does not attribute a competing approval to a withdrawal ($error)", async body => {
    let processed = false;
    requestWith((path, method) => {
      if (path === claim) return Response.json(processed ? { status: "approved", managementAvailable: false } : pending);
      if (path === exact && method === "POST") { processed = true; return Response.json(body, { status: 409 }); }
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
