import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClosureQueue } from "@/components/account/OwnedClosure";

const queue = "/api/v1/browser/console/closures";
const firstAdmin = "qa-admin-first";
const secondAdmin = "qa-admin-second";
const scoped = (url: string, account = firstAdmin) => url + "?" + new URLSearchParams({ account });
const requested_at = "2026-11-30T12:00:00Z";
const first = { id: "7b7ea4f1-c029-42f5-ae9a-218c5f28edb4", user_id: "account-first", status: "processing", requested_at };
const second = { id: "9db2f0de-0ef0-4850-8aae-38c5fb3887c1", user_id: "account-second", status: "processing", requested_at };
const pending = { ...first, id: "f735c0a0-3d74-4286-9a47-d2561355f081", user_id: "account-pending", status: "pending" };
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
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function fixture({ readAfterFinish, finishReply }: {
  readAfterFinish?: (attempt: number) => Response | Promise<Response> | undefined;
  finishReply?: () => Response;
} = {}) {
  let completed = false;
  let refreshes = 0;
  const requests = vi.fn(async (url: string, options: RequestInit) => {
    if ([scoped(queue), scoped(queue, secondAdmin)].includes(url) && options.method === "GET") return completed
      ? readAfterFinish?.(++refreshes) ?? Response.json([first]) : Response.json([first, second]);
    if (url === scoped(`${queue}/${second.id}/finish`) && options.method === "POST") {
      expect(JSON.parse(String(options.body))).toEqual({ confirmation: second.id });
      const response = finishReply?.() ?? new Response(null, { status: 204 });
      completed = response.status === 204;
      return response;
    }
    throw new Error("Unexpected closure queue request");
  });
  vi.stubGlobal("fetch", requests);
  return () => requests.mock.calls.map(([url, options]) => [options.method, url]);
}

async function mount(userId = firstAdmin) {
  await act(async () => root.render(
    <QueryClientProvider client={cache}><ClosureQueue userId={userId} onVerifySession={async () => false} /></QueryClientProvider>,
  ));
}

async function open(userId = firstAdmin) {
  await mount(userId);
  await vi.waitFor(() => expect(host.querySelectorAll("details")).toHaveLength(2));
}

const controls = (i: number) => {
  const details = host.querySelectorAll<HTMLDetailsElement>("details")[i];
  return { details, input: details.querySelector<HTMLInputElement>("input")!, button: details.querySelector<HTMLButtonElement>("button")! };
};

async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function setOpen(details: HTMLDetailsElement, open: boolean) {
  await act(async () => {
    details.open = open;
    details.dispatchEvent(new Event("toggle"));
  });
}

describe("admin account closure review", () => {
  it("bounds a stalled queue read and retries with the same administrator account", async () => {
    vi.useFakeTimers();
    let stalled: AbortSignal | null | undefined;
    const request = vi.fn(async (path: string, options: RequestInit) => {
      expect([options.method, path]).toEqual(["GET", scoped(queue)]);
      if (request.mock.calls.length === 1) {
        stalled = options.signal;
        return new Promise<Response>(() => {});
      }
      return Response.json([first, second, pending]);
    });
    vi.stubGlobal("fetch", request);
    await mount();
    await act(async () => vi.advanceTimersByTimeAsync(8_100));

    expect(stalled?.aborted).toBe(true);
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("Délai de réponse dépassé.");
    const retry = [...host.querySelectorAll("button")].find(button => button.textContent === "Réessayer de charger les demandes");
    expect(retry).toBeEnabled();
    expect(host.querySelector("details")).toBeNull();
    await act(async () => retry!.click());
    await act(async () => vi.advanceTimersByTimeAsync(100));
    expect(host.querySelectorAll("details")).toHaveLength(2);
    expect(host).toHaveTextContent(pending.user_id);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it.each(["start", "finish"] as const)("blocks %s on a changed session, without reading or replaying the decision", async operation => {
    const path = `${queue}/${operation === "start" ? pending.id : second.id}/${operation}`;
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (options.method === "GET" && url.split("?")[0] === queue) return Response.json([first, second, pending]);
      if (options.method === "POST" && url.split("?")[0] === path) return Response.json({ error: "Session modifiée" }, { status: 409 });
      throw new Error("Unexpected account-closure fixture request");
    });
    vi.stubGlobal("fetch", request);
    const start = () => [...host.querySelectorAll("button")].find(item => item.textContent === "Prendre en charge");
    await open();
    if (operation === "start") await act(async () => start()!.click());
    else {
      const b = controls(1);
      await setOpen(b.details, true);
      await type(b.input, second.id);
      await act(async () => b.button.click());
    }
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Session modifiée"));
    expect(host.querySelector('[role="status"]')).toBeNull();
    expect(start()).toBeUndefined();
    expect(host.querySelector("details")).toBeNull();
    expect(host).not.toHaveTextContent(second.user_id);
    expect(host).not.toHaveTextContent(pending.user_id);
    expect(request.mock.calls.map(([url, options]) => [options.method, url])).toEqual([
      ["GET", scoped(queue)], ["POST", scoped(path)],
    ]);

    await open(secondAdmin);
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(start()).toBeEnabled();
    expect(controls(1).input).toHaveValue("");
    expect(controls(1).button).toBeDisabled();
    expect(request).toHaveBeenLastCalledWith(scoped(queue, secondAdmin), expect.objectContaining({ method: "GET" }));
  });

  it("does not offer case decisions or generic retry if the initial account-scoped read refuses a changed session", async () => {
    const request = vi.fn(async () => Response.json({ error: "Session modifiée" }, { status: 409 }));
    vi.stubGlobal("fetch", request);
    await mount();
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Session modifiée"));
    expect(host.querySelector("details")).toBeNull();
    expect(host.querySelectorAll("button")).toHaveLength(1);
    expect(host.querySelector("button")).toHaveAccessibleName("Vérifier ma connexion pour les demandes de fermeture");
    expect(request).toHaveBeenCalledExactlyOnceWith(scoped(queue), expect.objectContaining({ method: "GET" }));
  });

  it("releases the queue after a stalled start response and reads the same scope without repeating the POST", async () => {
    const action = scoped(`${queue}/${pending.id}/start`);
    let started = false;
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (url === scoped(queue) && options.method === "GET") return Response.json([first, second,
        { ...pending, status: started ? "processing" : "pending" }]);
      if (url === action && options.method === "POST") {
        started = true;
        return new Promise<Response>(() => {});
      }
      throw new Error("Unexpected start fixture request");
    });
    vi.stubGlobal("fetch", request);
    await open();
    vi.useFakeTimers();
    try {
      await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent === "Prendre en charge")!.click());
      await act(async () => vi.advanceTimersByTimeAsync(8_100));
      expect(request.mock.calls.map(([url, options]) => [options.method, url])).toEqual([
        ["GET", scoped(queue)], ["POST", action], ["GET", scoped(queue)],
      ]);
      expect(request.mock.calls[1][1].signal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
    expect(host.querySelectorAll("details")).toHaveLength(3);
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("Délai de réponse dépassé.");
    expect(host.querySelector('[role="status"]')).toBeNull();
  });

  it("keeps the exact 204 start receipt and rereads the same admin queue", async () => {
    const action = scoped(`${queue}/${pending.id}/start`);
    let started = false;
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (url === scoped(queue) && options.method === "GET") return Response.json([first, second,
        { ...pending, status: started ? "processing" : "pending" }]);
      if (url === action && options.method === "POST") {
        expect(options.body).toBeUndefined();
        started = true;
        return new Response(null, { status: 204 });
      }
      throw new Error("Unexpected start fixture request");
    });
    vi.stubGlobal("fetch", request);
    await open();
    await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent === "Prendre en charge")!.click());
    await vi.waitFor(() => expect(host.querySelectorAll("details")).toHaveLength(3));
    expect(host.querySelector('[role="status"]')).toHaveTextContent(`Prise en charge confirmée pour la demande ${pending.id}`);
    expect(request.mock.calls.map(([url, options]) => [options.method, url])).toEqual([
      ["GET", scoped(queue)], ["POST", action], ["GET", scoped(queue)],
    ]);
  });

  it("does not arm a different case when its ID is entered in the wrong field", async () => {
    const requests = fixture();
    await open();
    const a = controls(0), b = controls(1);
    await setOpen(a.details, true);
    await setOpen(b.details, true);
    await type(a.input, second.id);
    expect(a.button).toBeDisabled();
    expect(b.input).toHaveValue("");
    expect(b.button).toBeDisabled();
    await act(async () => b.button.click());
    expect(requests()).toEqual([["GET", scoped(queue)]]);

    await type(b.input, second.id);
    expect(b.button).toBeEnabled();
    expect(a.button).toBeDisabled();
    await act(async () => b.button.click());
    await vi.waitFor(() => expect(host).not.toHaveTextContent(second.user_id));
    expect(host).toHaveTextContent(first.user_id);
    expect(requests()).toEqual([["GET", scoped(queue)], ["POST", scoped(`${queue}/${second.id}/finish`)], ["GET", scoped(queue)]]);
  });

  it("clears the case verification when the review panel is closed", async () => {
    const requests = fixture();
    await open();
    const a = controls(0);
    await setOpen(a.details, true);
    await type(a.input, first.id);
    expect(a.button).toBeEnabled();
    await setOpen(a.details, false);
    await setOpen(a.details, true);
    expect(a.input).toHaveValue("");
    expect(a.button).toBeDisabled();
    expect(requests()).toEqual([["GET", scoped(queue)]]);
  });

  it("does not carry a completed verification into a different admin view", async () => {
    const requests = fixture();
    await open();
    await setOpen(controls(0).details, true);
    await type(controls(0).input, first.id);
    expect(controls(0).button).toBeEnabled();

    await open(secondAdmin);
    expect(controls(0).input).toHaveValue("");
    expect(controls(0).button).toBeDisabled();
    expect(requests()).toEqual([["GET", scoped(queue)], ["GET", scoped(queue, secondAdmin)]]);
  });

  it("keeps the confirmed closure visible if reloading fails and retries only the queue read", async () => {
    const requests = fixture({ readAfterFinish: attempt => attempt === 1
      ? Response.json({ error: "Lecture de la file indisponible" }, { status: 503 }) : undefined });
    await open();
    const b = controls(1);
    await setOpen(b.details, true);
    await type(b.input, second.id);
    await act(async () => b.button.click());
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Lecture de la file indisponible"));
    expect(host.querySelector('[role="status"]')).toHaveTextContent(`Fermeture confirmée pour la demande ${second.id}`);
    const retry = [...host.querySelectorAll("button")].find(button => button.textContent === "Réessayer de charger les demandes");
    await vi.waitFor(() => expect(retry).toBeEnabled());
    await act(async () => retry!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent(first.user_id));
    expect(host).not.toHaveTextContent(second.user_id);
    expect(host.querySelector('[role="status"]')).toHaveTextContent(`Fermeture confirmée pour la demande ${second.id}`);
    expect(requests()).toEqual([["GET", scoped(queue)], ["POST", scoped(`${queue}/${second.id}/finish`)], ["GET", scoped(queue)], ["GET", scoped(queue)]]);
  });

  it("keeps a confirmed closure when its queue refresh stalls and retries only the read", async () => {
    vi.useFakeTimers();
    const requests = fixture({ readAfterFinish: attempt => attempt === 1 ? new Promise<Response>(() => {}) : undefined });
    await mount();
    await act(async () => vi.advanceTimersByTimeAsync(100));
    const b = controls(1);
    await setOpen(b.details, true);
    await type(b.input, second.id);
    await act(async () => b.button.click());
    await act(async () => vi.advanceTimersByTimeAsync(8_100));

    expect(host.querySelector('[role="alert"]')).toHaveTextContent("Délai de réponse dépassé.");
    expect(host.querySelector('[role="status"]')).toHaveTextContent(`Fermeture confirmée pour la demande ${second.id}`);
    const retry = [...host.querySelectorAll("button")].find(button => button.textContent === "Réessayer de charger les demandes");
    expect(retry).toBeEnabled();
    await act(async () => retry!.click());
    await act(async () => vi.advanceTimersByTimeAsync(100));
    expect(host).toHaveTextContent(first.user_id);
    expect(host).not.toHaveTextContent(second.user_id);
    expect(requests()).toEqual([
      ["GET", scoped(queue)], ["POST", scoped(`${queue}/${second.id}/finish`)], ["GET", scoped(queue)], ["GET", scoped(queue)],
    ]);
  });

  it.each([
    { status: 409, message: "Une vérification est encore nécessaire." },
    { status: 200, message: "Le serveur n’a pas confirmé la demande." },
  ])("does not claim success without the expected closure receipt ($status)", async ({ status, message }) => {
    const requests = fixture({ finishReply: () => Response.json({ error: "Une vérification est encore nécessaire." }, { status }) });
    await open();
    const b = controls(1);
    await setOpen(b.details, true);
    await type(b.input, second.id);
    await act(async () => b.button.click());
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent(message));
    expect(host.querySelector('[role="status"]')).toBeNull();
    expect(host).toHaveTextContent(second.user_id);
    expect(requests()).toEqual([["GET", scoped(queue)], ["POST", scoped(`${queue}/${second.id}/finish`)], ["GET", scoped(queue)]]);
  });
});
