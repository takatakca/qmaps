import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminOwnerTransfers from "@/pages/admin/AdminOwnerTransfers";

const fixture = vi.hoisted(() => ({ fetch: vi.fn(), admin: "qa-admin-a" }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://classic.example.test", "fixture-key", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: fixture.fetch },
  }) };
});
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: fixture.admin } }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/components/admin/AdminLayout", () => ({
  default: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));

const time = "2026-11-28T12:00:00.123456+00:00";
const id = (number: number) => `ca840001-0000-4000-8000-${String(number).padStart(12, "0")}`;
const business = id(500);
const row = (number: number, reason = `Demande de transfert [${number}]`) => ({
  id: id(number), business_id: business, claim_request_id: null, current_owner_user_id: id(501),
  requested_owner_user_id: id(502), status: "pending", reason, admin_note: null, created_at: time,
});
const transfers = Array.from({ length: 101 }, (_, index) => row(101 - index));
const after = `(created_at.lt.${time},and(created_at.eq.${time},id.lt.${id(2)}))`;

let host: HTMLDivElement;
let root: Root;
let readOlder: () => Promise<Response> | Response;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("confirm", () => true);
  fixture.admin = "qa-admin-a";
  readOlder = () => Response.json([row(1)]);
  fixture.fetch.mockReset().mockImplementation(async (input: string, init: RequestInit) => {
    const url = new URL(input);
    if (url.pathname === "/rest/v1/rpc/qmaps_decide_owner_transfer") {
      expect(init.method).toBe("POST");
      expect(JSON.parse(String(init.body))).toEqual({ p_request: id(1), p_decision: "approved", p_note: null });
      readOlder = () => Response.json([]);
      return Response.json("approved");
    }
    expect(init.method).toBe("GET");
    if (url.pathname === "/rest/v1/businesses") {
      expect(url.searchParams.get("id")).toBe(`in.(${business})`);
      return Response.json([{ id: business, name: "Commerce de recette", city: "Laval" }]);
    }
    expect(url.pathname).toBe("/rest/v1/business_owner_transfer_requests");
    const query = url.searchParams;
    if (query.has("or")) {
      expect(query.get("or")).toBe(after);
      expect(query.get("order")).toBe("created_at.desc,id.desc");
      expect(query.get("status")).toBe("eq.pending");
      return readOlder();
    }
    if (fixture.admin === "qa-admin-b") return Response.json([row(550, "Deuxième administrateur")]);
    if (query.get("status") === "eq.approved") {
      return Response.json([{ ...row(551, "Autre filtre"), status: "approved" }]);
    }
    return Response.json(transfers.slice(0, Number(query.get("limit"))));
  });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const mount = () => act(async () => root.render(<AdminOwnerTransfers />));
const button = (label: string) => [...host.querySelectorAll("button")].find(node => node.textContent?.trim() === label);
async function click(label: string, waitForResponse = true) {
  const action = button(label);
  expect(action, label).toBeEnabled();
  if (waitForResponse) await act(async () => action!.click());
  else await act(async () => { action!.click(); });
}

function listReads() {
  return fixture.fetch.mock.calls.map(([input]) => new URL(input))
    .filter(url => url.pathname === "/rest/v1/business_owner_transfer_requests");
}

describe("Classic administrator owner transfer pagination", () => {
  it("finds the 101st tied request, retries the same cursor, and decides the request on that page", async () => {
    await mount();
    expect(host).toHaveTextContent("Demande de transfert [2]");
    expect(host).not.toHaveTextContent("Demande de transfert [1]");

    readOlder = () => Response.json({ message: "fixture unreachable" }, { status: 503 });
    await click("Transferts plus anciens");
    expect(host).toHaveTextContent("Impossible de charger les demandes de transfert.");
    expect(host).toHaveTextContent("Page 2");
    readOlder = () => Response.json([row(1)]);
    await click("Réessayer");
    expect(listReads()[2].href).toBe(listReads()[1].href);
    expect(host).toHaveTextContent("Demande de transfert [1]");
    expect(host).not.toHaveTextContent("Demande de transfert [2]");
    expect(button("Transferts plus anciens")).toBeDisabled();

    await click("Approuver");
    expect(host).toHaveTextContent("Aucune demande sur cette page.");
    expect(listReads()[3].href).toBe(listReads()[1].href);
    await click("Transferts plus récents");
    expect(host).toHaveTextContent("Demande de transfert [2]");
    expect(listReads()[4].href).toBe(listReads()[0].href);
    expect(listReads()[0].searchParams.get("order")).toBe("created_at.desc,id.desc");
    expect(listReads()[0].searchParams.get("limit")).toBe("101");
    expect(fixture.fetch.mock.calls.filter(([, init]) => init.method !== "GET")).toHaveLength(1);
  });

  it.each(["filter", "account"])("resets the cursor and ignores a delayed read after a %s change", async kind => {
    await mount();
    let resolveOlder!: (response: Response) => void;
    readOlder = () => new Promise(resolve => { resolveOlder = resolve; });
    await click("Transferts plus anciens", false);
    expect(host).toHaveTextContent("Page 2");

    if (kind === "filter") {
      await click("Approuvé");
    } else {
      fixture.admin = "qa-admin-b";
      await mount();
    }
    const latest = kind === "filter" ? "Autre filtre" : "Deuxième administrateur";
    expect(host).toHaveTextContent(latest);
    expect(listReads().at(-1)?.searchParams.has("or")).toBe(false);
    await act(async () => resolveOlder(Response.json([row(1)])));
    expect(host).toHaveTextContent(latest);
    expect(host).not.toHaveTextContent("Demande de transfert [1]");
    expect(button("Transferts plus anciens")).toBeUndefined();
  });
});
