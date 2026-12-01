import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClosureQueue } from "@/components/account/OwnedClosure";

const queue = "/api/v1/browser/console/closures";
const requested_at = "2026-11-30T12:00:00Z";
const first = { id: "7b7ea4f1-c029-42f5-ae9a-218c5f28edb4", user_id: "account-first", status: "processing", requested_at };
const second = { id: "9db2f0de-0ef0-4850-8aae-38c5fb3887c1", user_id: "account-second", status: "processing", requested_at };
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
});

function fixture({ readAfterFinish, finishReply }: {
  readAfterFinish?: (attempt: number) => Response | undefined;
  finishReply?: () => Response;
} = {}) {
  let completed = false;
  let refreshes = 0;
  const requests = vi.fn(async (url: string, options: RequestInit) => {
    if (url === queue && options.method === "GET") return completed
      ? readAfterFinish?.(++refreshes) ?? Response.json([first]) : Response.json([first, second]);
    if (url === `${queue}/${second.id}/finish` && options.method === "POST") {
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

async function open(userId = "qa-admin-first") {
  await act(async () => root.render(
    <QueryClientProvider client={cache}><ClosureQueue userId={userId} /></QueryClientProvider>,
  ));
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
    expect(requests()).toEqual([["GET", queue]]);

    await type(b.input, second.id);
    expect(b.button).toBeEnabled();
    expect(a.button).toBeDisabled();
    await act(async () => b.button.click());
    await vi.waitFor(() => expect(host).not.toHaveTextContent(second.user_id));
    expect(host).toHaveTextContent(first.user_id);
    expect(requests()).toEqual([["GET", queue], ["POST", `${queue}/${second.id}/finish`], ["GET", queue]]);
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
    expect(requests()).toEqual([["GET", queue]]);
  });

  it("does not carry a completed verification into a different admin view", async () => {
    const requests = fixture();
    await open();
    await setOpen(controls(0).details, true);
    await type(controls(0).input, first.id);
    expect(controls(0).button).toBeEnabled();

    await open("qa-admin-second");
    expect(controls(0).input).toHaveValue("");
    expect(controls(0).button).toBeDisabled();
    expect(requests()).toEqual([["GET", queue], ["GET", queue]]);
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
    expect(requests()).toEqual([["GET", queue], ["POST", `${queue}/${second.id}/finish`], ["GET", queue], ["GET", queue]]);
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
    expect(requests()).toEqual([["GET", queue], ["POST", `${queue}/${second.id}/finish`], ["GET", queue]]);
  });
});
