import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminReports from "@/pages/admin/AdminReports";

const fixture = vi.hoisted(() => ({ fetch: vi.fn(), viewer: "qa-admin-a" }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: fixture.viewer } }) }));
vi.mock("@/components/admin/AdminLayout", () => ({
  default: ({children}: {children: ReactNode}) => <main>{children}</main>,
}));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://test.invalid", "cle-factice", {
    auth: { persistSession: false }, global: { fetch: fixture.fetch },
  }) };
});

const time = "2026-11-29T12:00:00.123456+00:00";
const id = (i: number) => `ca840001-0000-4000-8000-${String(i).padStart(12, "0")}`;
const row = (i: number, reason = `Motif [${i}]`) => ({
  id: id(i), target_id: id(500), reporter_user_id: id(501), status: "open",
  target_type: "business", reason, created_at: time, updated_at: time,
});
const rows = Array.from({ length: 201 }, (_, i) => row(201 - i));
const cursor = `(created_at.lt.${time},and(created_at.eq.${time},id.lt.${id(2)}))`;
let replyNext: () => Promise<Response> | Response;
let host: HTMLDivElement;
let root: Root;
let previousScroll: typeof HTMLElement.prototype.scrollIntoView;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  previousScroll = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = vi.fn();
  fixture.viewer = "qa-admin-a";
  replyNext = () => Response.json([row(1)]);
  fixture.fetch.mockReset().mockImplementation(async (input: string, options: RequestInit) => {
    expect(options.method).toBe("GET");
    const url = new URL(input);
    expect(url.pathname).toBe("/rest/v1/reports");
    const after = url.searchParams.get("or");
    if (after) {
      expect(after).toBe(cursor);
      expect(url.searchParams.get("order")).toBe("created_at.desc,id.desc");
      expect(url.searchParams.get("status")).toBe("eq.open");
      return replyNext();
    }
    if (fixture.viewer === "qa-admin-b") return Response.json([row(901, "Compte B seulement")]);
    if (url.searchParams.get("status") === "eq.resolved") return Response.json([{ ...row(902, "Dossier résolu"), status: "resolved" }]);
    const limit = Number(url.searchParams.get("limit"));
    return Response.json(rows.slice(0, limit));
  });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  if (previousScroll) HTMLElement.prototype.scrollIntoView = previousScroll;
  else delete HTMLElement.prototype.scrollIntoView;
  vi.unstubAllGlobals();
});

const mount = () => act(async () => root.render(<AdminReports />));
const button = (label: string) => [...host.querySelectorAll("button")].find(el => el.textContent?.trim() === label);
async function click(label: string, waitForResponse = true) {
  const action = button(label);
  expect(action, label).toBeEnabled();
  if (waitForResponse) await act(async () => action!.click());
  else await act(async () => { action!.click(); });
}

describe("Classic report queue continuation", () => {
  it("finds the 201st tied report, keeps the current page on failure, and can go back without writes", async () => {
    await mount();
    expect(host).toHaveTextContent("Motif [2]");
    expect(host).not.toHaveTextContent("Motif [1]");
    replyNext = () => Response.json({ message: "Unavailable" }, { status: 503 });
    await click("Plus anciens");
    expect(host).toHaveTextContent("Impossible de charger cette page de signalements.");
    expect(host).toHaveTextContent("Motif [2]");
    expect(host).not.toHaveTextContent("Motif [1]");
    replyNext = () => Response.json([row(1)]);
    await click("Plus anciens");
    expect(host).toHaveTextContent("Motif [1]");
    expect(host).not.toHaveTextContent("Motif [2]");
    expect(host).not.toHaveTextContent("Impossible de charger cette page de signalements.");
    await click("Plus récents");
    expect(host).toHaveTextContent("Motif [2]");
    expect(host).not.toHaveTextContent("Motif [1]");
    expect(fixture.fetch).toHaveBeenCalledTimes(4);
  });

  it.each(["filter", "account"])("ignores an old continuation after a %s change", async kind => {
    await mount();
    let finish!: (response: Response) => void;
    replyNext = () => new Promise(resolve => { finish = resolve; });
    await click("Plus anciens", false);
    expect(host).toHaveTextContent("Motif [2]");
    if (kind === "account") {
      fixture.viewer = "qa-admin-b";
      await mount();
    } else {
      const trigger = host.querySelector('[role="combobox"]')!;
      await act(async () => trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
      const selected = [...document.querySelectorAll('[role="option"]')].find(el => el.textContent === "Résolus")!;
      await act(async () => selected.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
    }
    const latest = kind === "account" ? "Compte B seulement" : "Dossier résolu";
    expect(host).toHaveTextContent(latest);
    await act(async () => finish(Response.json([row(1)])));
    expect(host).toHaveTextContent(latest);
    expect(host).not.toHaveTextContent("Motif [1]");
    expect(button("Plus anciens")).toBeUndefined();
  });

  it("locks pagination while a decision is executing or has an unconfirmed result", async () => {
    let finish!: (response: Response) => void;
    const get = fixture.fetch.getMockImplementation()!;
    fixture.fetch.mockImplementation((input: string, options: RequestInit) =>
      options.method === "PATCH" ? new Promise(resolve => { finish = resolve; }) : get(input, options));
    await mount();
    await click("Modérer");
    await click("Résolu", false);
    expect(button("Plus anciens")).toBeDisabled();
    await act(async () => finish(new Response(null, { status: 204 })));
    expect(button("Plus anciens")).toBeDisabled();
    expect(host).toHaveTextContent("Décision non confirmée");
    await click("Actualiser les signalements");
    expect(button("Plus anciens")).toBeEnabled();
    expect(fixture.fetch.mock.calls.map(([, options]) => options.method)).toEqual(["GET", "PATCH", "GET"]);
  });
});
