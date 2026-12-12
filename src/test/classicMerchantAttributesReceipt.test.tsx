import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import EditAttributesModal from "@/components/merchant/info/EditAttributesModal";
import type { Tables } from "@/integrations/supabase/types";

const fixture = vi.hoisted(() => ({ request: vi.fn(), close: vi.fn(), saved: vi.fn(), toast: vi.fn(), viewer: "qa-merchant" }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://test.invalid", "fixture-public-key", {
    auth: { persistSession: false }, global: { fetch: fixture.request },
  }) };
});
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: fixture.viewer }, loading: false }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: fixture.toast }) }));

const place = "7bb53cc9-759c-4ee9-8b90-6bdc85bcd512";
const owner = "qa-merchant";
const firstRevision = "2026-12-10T16:05:30.789123+00:00";
const secondRevision = "2026-12-10T16:06:20.000222+00:00";
const initial = { payment_methods: ["Espèces", "Mode historique"], languages: ["Français"], accessibility: [] };
const requested = { ...initial, payment_methods: [...initial.payment_methods, "Interac"] };
const shopFixture: Partial<Tables<"businesses">> = { id: place, owner_user_id: owner, updated_at: firstRevision, ...initial,
  name: "Commerce de recette", description: "Sans changement", attributes: { external_source: "Recette" } };
const shop = shopFixture as Tables<"businesses">;
const saved = { title: "Préférences sauvegardées" };
const failure = "L’enregistrement des préférences n’a pas été confirmé.";
const check = "Vérifier les préférences enregistrées";
const row = (fields = requested, values: Record<string, unknown> = {}) => ({
  id: place, owner_user_id: owner, updated_at: secondRevision, ...fields, ...values,
});
const calls = () => fixture.request.mock.calls.map(([, init]: [string, RequestInit]) => init.method);
const button = (name: string) => [...document.querySelectorAll("button")].find(node => node.textContent?.trim() === name);
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fixture.viewer = owner;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function open() {
  await act(async () => root.render(<EditAttributesModal open business={shop} onClose={fixture.close} onSaved={fixture.saved} />));
}
async function click(name: string) {
  const control = button(name);
  expect(control, name).toBeEnabled();
  await act(async () => control!.click());
}
function expectExactScope(index: number) {
  const url = new URL(fixture.request.mock.calls[index][0] as string);
  expect(url.pathname).toBe("/rest/v1/businesses");
  expect(url.searchParams.get("id")).toBe(`eq.${place}`);
  expect(url.searchParams.get("owner_user_id")).toBe(`eq.${owner}`);
  expect(url.searchParams.get("select")).toBe("id,owner_user_id,updated_at,payment_methods,languages,accessibility");
  return url.searchParams;
}

describe("reçu des préférences commerçant Classic", () => {
  it("keeps Interac selected and does not report a zero-row HTTP 204 as a save", async () => {
    fixture.request.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await open();
    await click("Interac");
    await click("Sauvegarder");
    expect(calls()).toEqual(["PATCH"]);
    expect(fixture.toast).not.toHaveBeenCalledWith(saved);
    expect(fixture.saved).not.toHaveBeenCalled();
    expect(fixture.close).not.toHaveBeenCalled();
    expect(button("Interac")).toHaveAttribute("aria-pressed", "true");
    expect(document.querySelector("[role=alert]")).toHaveTextContent(failure);
    expect(button("Sauvegarder")).toBeDisabled();
  });

  it("confirms exact values even when reordered and updates only the existing three groups", async () => {
    fixture.request.mockResolvedValueOnce(Response.json(row({ ...requested, payment_methods: [...requested.payment_methods].reverse() })));
    await open();
    await click("Interac");
    await click("Sauvegarder");
    expect(calls()).toEqual(["PATCH"]);
    const filter = expectExactScope(0);
    expect(filter.get("updated_at")).toBe(`eq.${firstRevision}`);
    const req = fixture.request.mock.calls[0][1] as RequestInit;
    expect(new Headers(req.headers).get("prefer")).toContain("return=representation");
    expect(JSON.parse(String(req.body))).toEqual(requested);
    expect(fixture.toast).toHaveBeenCalledExactlyOnceWith(saved);
    expect(fixture.saved).toHaveBeenCalledOnce();
    expect(fixture.close).toHaveBeenCalledOnce();
  });

  it.each([
    ["mismatched place", () => Response.json(row(requested, { id: "other-shop" }))],
    ["mismatched owner", () => Response.json(row(requested, { owner_user_id: "other-merchant" }))],
    ["mismatched language", () => Response.json(row({ ...requested, languages: ["Anglais"] }))],
    ["duplicate accessibility", () => Response.json(row({ ...requested, accessibility: ["Entrée sans marches", "Entrée sans marches"] }))],
    ["failed write", () => Response.json({ message: "Service de recette indisponible" }, { status: 503 })],
  ])("retains the draft rather than reporting success for %s", async (_label, response) => {
    fixture.request.mockImplementationOnce(async () => response());
    await open();
    await click("Interac");
    await click("Sauvegarder");
    expect(calls()).toEqual(["PATCH"]);
    expect(fixture.close).not.toHaveBeenCalled();
    expect(fixture.toast).not.toHaveBeenCalledWith(saved);
    expect(button("Interac")).toHaveAttribute("aria-pressed", "true");
    expect(document.querySelector("[role=alert]")).toHaveTextContent(failure);
  });

  it("confirms a lost PATCH solely after an explicit, matching GET", async () => {
    fixture.request.mockRejectedValueOnce(new TypeError("Réponse de recette perdue"))
      .mockResolvedValueOnce(Response.json([row()]));
    await open();
    await click("Interac");
    await click("Sauvegarder");
    expect(calls()).toEqual(["PATCH"]);
    expect(fixture.toast).not.toHaveBeenCalledWith(saved);
    await click(check);
    expect(calls()).toEqual(["PATCH", "GET"]);
    expectExactScope(1);
    expect(fixture.toast).toHaveBeenCalledExactlyOnceWith(saved);
    expect(fixture.saved).toHaveBeenCalledOnce();
  });

  it("does not replay after a different GET and only saves on a new explicit action", async () => {
    fixture.request.mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(Response.json([row(initial)]))
      .mockResolvedValueOnce(Response.json(row()));
    await open();
    await click("Interac");
    await click("Sauvegarder");
    await click(check);
    expect(calls()).toEqual(["PATCH", "GET"]);
    expect(fixture.toast).not.toHaveBeenCalledWith(saved);
    expect(button("Interac")).toHaveAttribute("aria-pressed", "true");
    await click("Sauvegarder");
    expect(calls()).toEqual(["PATCH", "GET", "PATCH"]);
    expect(expectExactScope(2).get("updated_at")).toBe(`eq.${secondRevision}`);
  });

  it("blocks a different account from keeping the old owner's editor or accepting a late receipt", async () => {
    let reply!: (response: Response) => void;
    fixture.request.mockImplementationOnce(() => new Promise<Response>(resolve => { reply = resolve; }));
    await open();
    await click("Interac");
    await click("Sauvegarder");
    const request = fixture.request.mock.calls[0][1] as RequestInit;
    fixture.viewer = "qa-second-merchant";
    await open();
    expect(request.signal?.aborted).toBe(true);
    expect(button("Sauvegarder")).toBeUndefined();
    await act(async () => reply(Response.json(row())));
    expect(fixture.toast).not.toHaveBeenCalledWith(saved);
    expect(fixture.saved).not.toHaveBeenCalled();
    expect(calls()).toEqual(["PATCH"]);
  });
});
