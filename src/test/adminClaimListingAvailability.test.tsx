import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminClaims from "@/pages/admin/AdminClaims";

const fixture = vi.hoisted(() => ({ request: vi.fn(), toast: vi.fn(), confirm: vi.fn() }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://test.invalid", "fixture-public-key", {
    auth: { persistSession: false }, global: { fetch: fixture.request },
  }) };
});
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "qa-admin" } }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: fixture.toast }) }));
vi.mock("@/components/admin/AdminLayout", () => ({ default: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));

const claim = { id: "88cc139d-b179-4e4e-a6d2-6cf5ef01dfd7", business_id: "0ea9813f-9973-47da-9f69-c43c374630a9",
  user_id: "qa-claimant", status: "pending", contact_name: "Demandeur de recette", business_email: "test@example.invalid",
  created_at: "2026-12-10T12:00:00Z", updated_at: "2026-12-10T12:01:13.567123+00:00" };
const listing = { id: claim.business_id, name: "Commerce de recette", city: "Laval", is_claimed: false, owner_user_id: null };
type Business = typeof listing & { is_active?: boolean };
const publicBusiness = { ...listing, is_active: true };
const hiddenBusiness = { ...listing, is_active: false };
const unverifiedBusiness: Business = listing;
const claims = "/rest/v1/business_claim_requests";
const businesses = "/rest/v1/businesses";
const audit = "/rest/v1/admin_audit_logs";
const calls = () => fixture.request.mock.calls.map(([url, options]: [string, RequestInit]) =>
  [options.method, new URL(url).pathname]);
const writes = () => calls().filter(([method]) => method !== "GET");
const button = (name: string) => [...host.querySelectorAll("button")].find(node => node.textContent?.trim() === name);
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("confirm", fixture.confirm);
  fixture.confirm.mockReturnValue(true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function serve(joined: Business, authoritative: Business = joined, hideAfterDecision = false) {
  let current = authoritative;
  let currentClaim = "pending";
  fixture.request.mockImplementation(async (input: string, options: RequestInit) => {
    const url = new URL(input);
    if (url.pathname === claims && options.method === "GET") {
      return Response.json(currentClaim === "pending" ? [{ ...claim, business: joined }] : []);
    }
    if (url.pathname === businesses && options.method === "GET") {
      expect(url.searchParams.get("id")).toBe(`eq.${claim.business_id}`);
      return Response.json([current]);
    }
    if (url.pathname === claims && options.method === "PATCH") {
      const patch = JSON.parse(String(options.body));
      currentClaim = patch.status;
      if (hideAfterDecision) current = hiddenBusiness;
      return Response.json({ id: claim.id, status: currentClaim, reviewed_by: patch.reviewed_by, admin_note: patch.admin_note });
    }
    if (url.pathname === businesses && options.method === "PATCH") {
      if (url.searchParams.get("is_active") === "eq.true" && !current.is_active) return new Response(null, { status: 204 });
      return Response.json({ id: claim.business_id, is_active: current.is_active, is_claimed: true, owner_user_id: claim.user_id });
    }
    if (url.pathname === audit && options.method === "POST") return new Response(null, { status: 201 });
    throw new Error("Unexpected synthetic HTTP request");
  });
}
async function open() {
  await act(async () => root.render(<AdminClaims />));
  expect(host).toHaveTextContent(claim.contact_name);
}
async function click(name: string) {
  expect(button(name), name).toBeInTheDocument();
  await act(async () => button(name)!.click());
}

describe("disponibilité de la fiche à approuver dans la file Classic", () => {
  it.each([hiddenBusiness, unverifiedBusiness])("blocks a previously inactive or unverified listing without blocking rejection", async business => {
    serve(business);
    await open();
    expect(button("Approuver")).toBeDisabled();
    expect(button("Rejeter")).toBeEnabled();
    await click("Approuver");
    expect(writes()).toEqual([]);
    expect(host).toHaveTextContent(business.is_active === false ? "Fiche inactive" : "Fiche non vérifiée");
    const listUrl = new URL(fixture.request.mock.calls[0][0] as string);
    expect(listUrl.searchParams.get("select")).toContain("is_active");
    await click("Rejeter");
    expect(writes()).toEqual([["PATCH", claims], ["POST", audit]]);
    expect(fixture.toast).toHaveBeenCalledWith({ title: "Revendication rejetée" });
  });

  it("stops before recording any decision if the action read finds the listing now hidden", async () => {
    serve(publicBusiness, hiddenBusiness);
    await open();
    expect(button("Approuver")).toBeEnabled();
    await click("Approuver");
    expect(calls()).toEqual([["GET", claims], ["GET", businesses]]);
    expect(button("Approuver")).toBeDisabled();
    expect(button("Rejeter")).toBeEnabled();
    expect(host).toHaveTextContent("Fiche inactive");
    expect(fixture.toast).not.toHaveBeenCalledWith({ title: "Revendication approuvée" });
  });

  it("allows a new ordinary approval after an exact active reread and guards the attribution write", async () => {
    serve(hiddenBusiness, publicBusiness);
    await open();
    await click("Relire la fiche");
    expect(button("Approuver")).toBeEnabled();
    expect(writes()).toEqual([]);
    await click("Approuver");
    expect(writes()).toEqual([["PATCH", claims], ["PATCH", businesses], ["POST", audit]]);
    const raw = fixture.request.mock.calls.find(([url, options]: [string, RequestInit]) =>
      new URL(url).pathname === businesses && options.method === "PATCH")?.[0];
    const params = new URL(raw as string).searchParams;
    expect(params.get("is_active")).toBe("eq.true");
    expect(params.get("select")).toContain("is_active");
    expect(fixture.toast).toHaveBeenCalledWith({ title: "Revendication approuvée" });
  });

  it("keeps an approval receipt distinct from unconfirmed attribution if visibility changes between writes", async () => {
    serve(publicBusiness, publicBusiness, true);
    await open();
    await click("Approuver");
    expect(writes()).toEqual([["PATCH", claims], ["PATCH", businesses]]);
    expect(fixture.toast).not.toHaveBeenCalledWith({ title: "Revendication approuvée" });
    expect(fixture.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Décision enregistrée, suivi non confirmé" }));
    expect(calls().at(-1)).toEqual(["GET", claims]);
  });
});
