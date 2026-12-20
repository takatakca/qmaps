import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OwnedClosure } from "@/components/account/OwnedClosure";

const path = "/api/v1/browser/me/closure";
const a = "8cf5a25f-4630-4414-bfdf-000000000011";
const b = "8cf5a25f-4630-4414-bfdf-000000000012";
const route = (id: string) => `${path}?account=${id}`;
const pending = { id: "2d08ed5b-d599-49fe-a119-60386d88c0a4", status: "pending", requested_at: "2026-12-01T12:00:00Z" };
const requestLabel = "Demander la suppression de mon compte";
const cancelLabel = "Annuler ma demande";
let host: HTMLDivElement;
let root: Root;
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

async function mount(account = a) {
  await act(async () => root.render(
    <QueryClientProvider client={cache}><OwnedClosure userId={account} /></QueryClientProvider>,
  ));
}

function fixture(initial = new Map<string, typeof pending>()) {
  let principal = a;
  const state = new Map(initial);
  const changes: Array<[string, string]> = [];
  const request = vi.fn(async (url: string, options: RequestInit) => {
    const target = new URL(url, "https://qmaps.test");
    if (target.pathname !== path) throw new Error("Unexpected closure fixture request");
    if (target.searchParams.has("account") && target.searchParams.get("account") !== principal)
      return Response.json({ error: "Session modifiée" }, { status: 409 });
    const method = options.method;
    if (method === "POST") {
      expect(JSON.parse(String(options.body))).toEqual({ confirmation: "DELETE" });
      state.set(principal, pending);
      changes.push([principal, method]);
    } else if (method === "DELETE") {
      state.set(principal, { ...pending, status: "canceled" });
      changes.push([principal, method]);
    } else if (method !== "GET") throw new Error("Unexpected closure fixture method");
    return Response.json({ request: state.get(principal) ?? null });
  });
  vi.stubGlobal("fetch", request);
  return { switchTo: (id: string) => { principal = id; }, state, changes,
    calls: () => request.mock.calls.map(([url, options]) => [options.method, url]) };
}

const control = (label: string) => [...host.querySelectorAll("button")].find(button => button.textContent === label);
const confirmation = () => host.querySelector<HTMLInputElement>("#confirm-closure");
async function typeToken() {
  await vi.waitFor(() => expect(confirmation()).toBeInTheDocument());
  const input = confirmation()!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "DELETE");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("client closure bound to its current account", () => {
  it("bounds a suspended request read and lets the same account retry the GET", async () => {
    const signals: AbortSignal[] = [];
    const request = vi.fn(async (_url: string, options: RequestInit) => {
      if (!options.signal) throw new Error("Expected a cancellable account read");
      signals.push(options.signal);
      return signals.length === 1
        ? new Promise<Response>(() => {})
        : Response.json({ request: pending });
    });
    vi.stubGlobal("fetch", request);
    vi.useFakeTimers();
    try {
      await mount();
      await vi.waitFor(() => expect(signals).toHaveLength(1));
      expect(host.querySelector("form")).toBeNull();
      await act(async () => vi.advanceTimersByTimeAsync(8_100));
      expect(signals[0].aborted).toBe(true);
      await vi.waitFor(() => expect(control("Réessayer")).toBeEnabled());
      await act(async () => control("Réessayer")!.click());
      await vi.waitFor(() => expect(control(cancelLabel)).toBeEnabled());
      expect(request.mock.calls.map(([url, options]) => [options.method, url])).toEqual([
        ["GET", route(a)], ["GET", route(a)],
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(["POST", "DELETE"] as const)("does not change account B from account A's open form (%s)", async method => {
    const f = fixture(method === "DELETE" ? new Map([[a, pending], [b, pending]]) : undefined);
    const label = method === "POST" ? requestLabel : cancelLabel;
    await mount();
    if (method === "POST") await typeToken();
    await vi.waitFor(() => expect(control(label)).toBeEnabled());
    f.switchTo(b);
    await act(async () => control(label)!.click());
    expect(f.changes).toEqual([]);
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Session modifiée"));
    expect(control(label)).toBeDisabled();
    if (method === "POST") {
      expect(confirmation()).toHaveValue("DELETE");
      expect(confirmation()).toBeDisabled();
    }
    await act(async () => control(label)!.click());
    expect(f.calls()).toEqual([["GET", route(a)], [method, route(a)]]);
    expect(f.state.get(b)).toEqual(method === "DELETE" ? pending : undefined);

    await mount(b);
    await vi.waitFor(() => expect(f.calls()).toContainEqual(["GET", route(b)]));
    await vi.waitFor(() => expect(control(label)).toBeInTheDocument());
    expect(host.querySelector('[role="alert"]')).toBeNull();
    if (method === "POST") expect(confirmation()).toHaveValue("");
    else expect(control(label)).toBeEnabled();
  });

  it.each(["POST", "DELETE"] as const)("recovers the scoped state after suspended %s and a suspended first read", async method => {
    const initial = method === "POST" ? null : pending;
    const recorded = method === "POST" ? pending : { ...pending, status: "canceled" };
    const label = method === "POST" ? requestLabel : cancelLabel;
    const stalled = new Promise<Response>(() => {});
    const request = vi.fn<(url: string, options: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(Response.json({ request: initial }))
      .mockReturnValueOnce(stalled).mockReturnValueOnce(stalled)
      .mockResolvedValueOnce(Response.json({ request: recorded }));
    vi.stubGlobal("fetch", request);
    await mount();
    if (method === "POST") await typeToken();
    await vi.waitFor(() => expect(control(label)).toBeEnabled());

    vi.useFakeTimers();
    try {
      await act(async () => control(label)!.click());
      await act(async () => { await vi.advanceTimersByTimeAsync(8_100); });
      expect(request.mock.calls[1][1].signal?.aborted).toBe(true);
      await act(async () => { await vi.advanceTimersByTimeAsync(8_100); });
      expect(request.mock.calls[2][1].signal?.aborted).toBe(true);
      expect(control(label)).toBeUndefined();
      expect(control("Réessayer")).toBeEnabled();
      await act(async () => control("Réessayer")!.click());
      await act(async () => { await vi.advanceTimersByTimeAsync(25); });
      if (method === "POST") expect(control(cancelLabel)).toBeEnabled();
      else expect(control(requestLabel)).toBeDisabled();
      expect(request.mock.calls.map(([url, options]) => [options.method, url])).toEqual([
        ["GET", route(a)], [method, route(a)], ["GET", route(a)], ["GET", route(a)],
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not show B’s pending request or offer a retry when the initial read expects A", async () => {
    const f = fixture(new Map([[b, pending]]));
    f.switchTo(b);
    await mount(a);
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Session modifiée"));
    expect(host.querySelector("form, button")).toBeNull();
    expect(host).not.toHaveTextContent(cancelLabel);
    expect(f.calls()).toEqual([["GET", route(a)]]);
  });

  it("keeps the existing 200 request and cancellation receipts for the same account", async () => {
    const f = fixture();
    await mount();
    await typeToken();
    await act(async () => control(requestLabel)!.click());
    await vi.waitFor(() => expect(control(cancelLabel)).toBeEnabled());
    await act(async () => control(cancelLabel)!.click());
    await vi.waitFor(() => expect(control(requestLabel)).toBeDisabled());
    expect(f.state.get(a)?.status).toBe("canceled");
    expect(f.changes).toEqual([[a, "POST"], [a, "DELETE"]]);
    expect(f.calls()).toEqual([
      ["GET", route(a)], ["POST", route(a)], ["GET", route(a)], ["DELETE", route(a)], ["GET", route(a)],
    ]);
  });
});
