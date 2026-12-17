import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import type { Session } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminBusinesses from "@/pages/admin/AdminBusinesses";

const api = vi.hoisted(() => ({
  fetch: vi.fn<(raw: string, init: RequestInit) => Promise<Response>>(),
  toast: vi.fn(),
  actor: "",
  transportActor: null as string | null,
}));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  const supabase = createClient("https://recette.invalid", "fixture-public-key", {
    auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: api.fetch },
  });
  vi.spyOn(supabase.auth, "getSession").mockImplementation(async () => ({
    data: { session: fixtureSession(api.transportActor ?? api.actor) }, error: null,
  }));
  return { supabase };
});
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: fixtureSession().user, session: fixtureSession(), loading: false, rolesLoading: false, isAdmin: true }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: api.toast }) }));
vi.mock("@/components/admin/AdminLayout", () => ({ default: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));

const administrator = "d178b94e-4d7e-4eb8-9ad1-b43b320b79d2";
const nextAdministrator = "3256a1f1-3dda-459d-a094-e5cd38d2fb4d";
const claim = {
  id: "af5afc44-bf12-4462-81fe-23eba9233c65",
  business_id: "8c9bfd00-00a0-4a2f-8748-03efe1928787",
  user_id: "691170ad-a9df-41ba-b823-fe6b555e1c93",
  status: "pending",
  note: "Dossier de recette",
  created_at: "2026-12-10T12:00:00+00:00",
  updated_at: "2026-12-10T12:00:00.001231+00:00",
};
const business = {
  id: claim.business_id, name: "Commerce de recette", city: "Laval", is_active: true, is_claimed: false,
  owner_user_id: null, takatak_client_id: null, created_at: "2026-12-10T11:00:00+00:00",
};
const exactArgs = {
  p_claim_id: claim.id,
  p_business_id: claim.business_id,
  p_user_id: claim.user_id,
  p_expected_updated_at: claim.updated_at,
};
const receipt = {
  claim_id: claim.id, business_id: claim.business_id, user_id: claim.user_id, status: "approved",
  owner_user_id: claim.user_id, is_claimed: true, merchant: true, updated_at: "2026-12-10T13:04:05.123456+00:00",
};
const approved = { ...claim, status: receipt.status, updated_at: receipt.updated_at };
const rpcPath = "/rest/v1/rpc/qmaps_approve_legacy_business_claim";
const claimPath = "/rest/v1/business_claims";
const success = { title: "Réclamation approuvée" };
const readLabel = "Relire la réclamation";
const replayLabel = "Reprendre l’approbation";
const conflict = () => Response.json({ code: "PT409", message: "Legacy claim revision changed" }, { status: 409 });
const missingRpc = () => Response.json({ code: "PGRST202", message: "Could not find the function in the schema cache" }, { status: 404 });

function fixtureSession(actor = api.actor): Session {
  return {
    user: { id: actor, app_metadata: {}, user_metadata: {}, aud: "authenticated", created_at: claim.created_at },
    access_token: `local-fixture-${actor}`,
    token_type: "bearer",
    refresh_token: "fixture-refresh-token",
    expires_in: 3600,
  };
}

let host: HTMLDivElement;
let root: Root;
let currentClaim: typeof claim | null;
let listedClaims: typeof claim[];
let approvalResponse: () => Response | Promise<Response>;
let queueResponse: () => Response | Promise<Response>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  api.actor = administrator;
  api.transportActor = null;
  currentClaim = claim;
  listedClaims = [claim];
  queueResponse = () => Response.json(listedClaims);
  approvalResponse = () => {
    currentClaim = approved;
    listedClaims = [];
    return Response.json(receipt);
  };
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  api.fetch.mockImplementation(async (raw, init) => {
    const url = new URL(raw);
    if (url.pathname === "/auth/v1/user" && init.method === "GET") return Response.json(fixtureSession().user);
    if (url.pathname === "/rest/v1/businesses" && init.method === "GET") return Response.json([business]);
    if (url.pathname === claimPath && init.method === "GET") {
      return url.searchParams.has("id") ? Response.json(currentClaim ? [currentClaim] : []) : queueResponse();
    }
    if (url.pathname === rpcPath && init.method === "POST") return approvalResponse();
    // Reproduce the old handler's false success on the empty attribution response.
    if (init.method === "PATCH") return new Response(null, { status: 204 });
    if (url.pathname === "/rest/v1/user_roles" && init.method === "POST") return new Response(null, { status: 201 });
    throw new Error(`Unexpected fixture request ${init.method} ${url.pathname}`);
  });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const button = (label: string) => [...host.querySelectorAll("button")].find(el => el.textContent?.trim() === label);
const writes = () => api.fetch.mock.calls
  .filter(([raw, init]) => new URL(raw).pathname.startsWith("/rest/v1/") && init.method !== "GET")
  .map(([raw, init]) => ({
    path: new URL(raw).pathname,
    method: init.method,
    body: JSON.parse(String(init.body)),
    authorization: new Headers(init.headers).get("authorization"),
  }));
const request = (body = exactArgs) => ({
  path: rpcPath, method: "POST", body, authorization: `Bearer local-fixture-${administrator}`,
});

async function click(label: string) {
  const action = button(label);
  expect(action, label).toBeEnabled();
  await act(async () => action!.click());
}

async function open() {
  await act(async () => root.render(<MemoryRouter initialEntries={["/admin/businesses?tab=claims"]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <AdminBusinesses />
  </MemoryRouter>));
}

describe("Classic claim approval through the atomic RPC", () => {
  it("sends one exact authenticated decision and removes only the approved application", async () => {
    const other = { ...claim, id: "f5737915-feed-42a1-a818-72c085b290a4", note: "Autre dossier" };
    listedClaims = [claim, other];
    approvalResponse = () => {
      currentClaim = approved;
      listedClaims = [other];
      return Response.json(receipt);
    };
    await open();
    await click("Approuver");
    expect(writes()).toEqual([request()]);
    expect(api.toast).toHaveBeenCalledWith(expect.objectContaining(success));
    expect(host).not.toHaveTextContent(claim.note);
    expect(host).toHaveTextContent(other.note);
  });

  it("does not send the administrator's approval with another session's SDK bearer", async () => {
    await open();
    api.transportActor = nextAdministrator;
    await click("Approuver");
    expect(writes()).not.toContainEqual(expect.objectContaining({ authorization: `Bearer local-fixture-${nextAdministrator}` }));
  });

  it.each([
    ["claim", { ...receipt, claim_id: administrator }],
    ["business", { ...receipt, business_id: administrator }],
    ["applicant", { ...receipt, user_id: administrator }],
    ["status", { ...receipt, status: "pending" }],
    ["owner", { ...receipt, owner_user_id: administrator }],
    ["claim flag", { ...receipt, is_claimed: false }],
    ["role", { ...receipt, merchant: false }],
    ["revision", { ...receipt, updated_at: null }],
  ])("keeps the original application when a 200 disagrees on the %s", async (_, mismatch) => {
    approvalResponse = () => Response.json(mismatch);
    await open();
    await click("Approuver");
    expect(writes()).toEqual([request()]);
    expect(api.toast).not.toHaveBeenCalledWith(expect.objectContaining(success));
    expect(host).toHaveTextContent(claim.note);
  });

  it.each([204, 404])("keeps an empty %s receipt apart from the claim read, then resumes the original approval request", async status => {
    approvalResponse = () => {
      currentClaim = approved;
      listedClaims = [];
      return new Response(null, { status });
    };
    await open();
    await click("Approuver");
    expect(writes()).toEqual([request()]);
    expect(api.toast).not.toHaveBeenCalledWith(expect.objectContaining(success));
    expect(host).toHaveTextContent(claim.note);
    const beforeRead = api.fetch.mock.calls.length;
    await click(readLabel);
    const reads = api.fetch.mock.calls.slice(beforeRead);
    const restReads = reads.filter(([raw]) => new URL(raw).pathname.startsWith("/rest/v1/"));
    expect(restReads).toHaveLength(1);
    const [claimRead, claimReadOptions] = restReads[0];
    expect(new URL(claimRead).pathname).toBe(claimPath);
    expect(new URL(claimRead).searchParams.get("id")).toBe(`eq.${claim.id}`);
    expect(claimReadOptions.method).toBe("GET");
    expect(new Headers(claimReadOptions.headers).get("authorization")).toBe(request().authorization);
    expect(writes()).toEqual([request()]);
    expect(api.toast).not.toHaveBeenCalledWith(expect.objectContaining(success));
    expect(host).toHaveTextContent(claim.note);
    expect(host).toHaveTextContent("La relance utilise la même demande.");

    approvalResponse = () => Response.json(receipt);
    await click(replayLabel);
    expect(writes()).toEqual([request(), request()]);
    expect(api.toast).toHaveBeenCalledWith(expect.objectContaining(success));
    expect(host).toHaveTextContent("Aucune réclamation en attente.");
  });

  it.each([
    ["PGRST202", missingRpc],
    ["a 404 with error content", () => Response.json({ message: "Not Found" }, { status: 404 })],
  ])("reports an unavailable RPC for %s without falling back to any table write", async (_, unavailable) => {
    approvalResponse = unavailable;
    await open();
    await click("Approuver");
    expect(writes()).toEqual([request()]);
    expect(api.toast).not.toHaveBeenCalledWith(expect.objectContaining(success));
    expect(api.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Approbation indisponible" }));
    expect(host).toHaveTextContent(claim.note);
    expect(button(replayLabel)).toBeUndefined();
  });

  it.each([
    ["a conflict", conflict],
    ["a missing RPC", missingRpc],
  ])("retains the ambiguous original attempt when the retry gets %s", async (_, failedRetry) => {
    approvalResponse = () => new Response(null, { status: 204 });
    await open();
    await click("Approuver");
    approvalResponse = failedRetry;
    await click(replayLabel);
    await click(readLabel);
    expect(writes()).toEqual([request(), request()]);
    expect(api.toast).not.toHaveBeenCalledWith(expect.objectContaining(success));
    expect(host).toHaveTextContent(claim.note);
    expect(button("Approuver")).toBeDisabled();
    expect(button(replayLabel)).toBeEnabled();
  });

  it("keeps an ambiguous request locked while the same pending revision or a different application is read", async () => {
    approvalResponse = () => Response.json({ ...receipt, merchant: false });
    await open();
    await click("Approuver");
    expect(writes()).toEqual([request()]);
    await click(readLabel);
    expect(button("Approuver")).toBeDisabled();
    expect(button(replayLabel)).toBeEnabled();

    currentClaim = {
      ...claim,
      business_id: administrator,
      updated_at: "2026-12-10T12:00:00.001232+00:00",
      note: "Une autre réclamation",
    };
    await click(readLabel);
    expect(host).not.toHaveTextContent(currentClaim.note);
    expect(host).toHaveTextContent(claim.note);
    expect(button("Approuver")).toBeDisabled();
    expect(writes()).toEqual([request()]);
  });

  it("rearms a conflicted application with its newly read exact revision", async () => {
    approvalResponse = conflict;
    await open();
    await click("Approuver");
    expect(writes()).toEqual([request()]);
    expect(api.toast).not.toHaveBeenCalledWith(expect.objectContaining(success));
    expect(api.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "La réclamation ou la fiche a changé" }));
    expect(button(replayLabel)).toBeUndefined();
    const updated_at = "2026-12-10T12:00:00.001232+00:00";
    currentClaim = { ...claim, updated_at };
    await click(readLabel);
    expect(writes()).toEqual([request()]);
    approvalResponse = () => {
      listedClaims = [];
      return Response.json(receipt);
    };
    await click("Approuver");
    expect(writes()).toEqual([request(), request({ ...exactArgs, p_expected_updated_at: updated_at })]);
    expect(api.toast).toHaveBeenCalledWith(expect.objectContaining(success));
  });

  it.each(["approved", "rejected"])("clears a definitively conflicted application read as %s without announcing success", async status => {
    approvalResponse = conflict;
    await open();
    await click("Approuver");
    currentClaim = { ...approved, status };
    listedClaims = [];
    await click(readLabel);
    expect(host).not.toHaveTextContent(claim.note);
    expect(host).toHaveTextContent("Aucune réclamation en attente.");
    expect(writes()).toEqual([request()]);
    expect(api.toast).not.toHaveBeenCalledWith(expect.objectContaining(success));
  });

  it("keeps an unresolved attempt when a different application is confirmed", async () => {
    const other = { ...claim, id: "f5737915-feed-42a1-a818-72c085b290a4", note: "Autre dossier" };
    listedClaims = [claim, other];
    approvalResponse = () => {
      currentClaim = approved;
      listedClaims = [other];
      return new Response(null, { status: 204 });
    };
    await open();
    await click("Approuver");
    approvalResponse = () => {
      listedClaims = [];
      return Response.json({ ...receipt, claim_id: other.id });
    };
    const otherApproval = [...host.querySelectorAll("button")]
      .find(el => el.textContent?.trim() === "Approuver" && !el.disabled);
    expect(otherApproval).toBeEnabled();
    await act(async () => otherApproval!.click());
    expect(writes()).toEqual([request(), request({ ...exactArgs, p_claim_id: other.id })]);
    expect(host).not.toHaveTextContent(other.note);
    expect(host).toHaveTextContent(claim.note);
    expect(button(replayLabel)).toBeEnabled();
  });

  it("ignores a delayed receipt after a different administrator opens the queue", async () => {
    let complete!: (response: Response) => void;
    approvalResponse = () => new Promise(resolve => { complete = resolve; });
    await open();
    await click("Approuver");
    expect(writes()).toEqual([request()]);
    const other = { ...claim, id: "f5737915-feed-42a1-a818-72c085b290a4", note: "Dossier de l’autre session" };
    listedClaims = [other];
    api.actor = nextAdministrator;
    await open();
    expect(host).toHaveTextContent(other.note);
    await act(async () => complete(Response.json(receipt)));
    expect(api.toast).not.toHaveBeenCalledWith(expect.objectContaining(success));
    expect(host).toHaveTextContent(other.note);
    expect(button(replayLabel)).toBeUndefined();
    expect(writes()).toEqual([request()]);
  });

  it("ignores a delayed queue read after a different administrator opens the page", async () => {
    let complete!: (response: Response) => void;
    queueResponse = () => new Promise(resolve => { complete = resolve; });
    await open();
    const other = { ...claim, id: "f5737915-feed-42a1-a818-72c085b290a4", note: "Dossier de l’autre session" };
    api.actor = nextAdministrator;
    queueResponse = () => Response.json([other]);
    await open();
    expect(host).toHaveTextContent(other.note);
    await act(async () => complete(Response.json([claim])));
    expect(host).toHaveTextContent(other.note);
    expect(host).not.toHaveTextContent(claim.note);
    expect(writes()).toEqual([]);
  });
});
