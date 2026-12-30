import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import MerchantGuestManager from "@/pages/MerchantGuestManager";
import type { GuestRequest } from "@/lib/guestRequests";

const backend = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "owner" } }) }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://reception-recette.example.invalid", "fake-test-key", {
    auth: { persistSession: false, detectSessionInUrl: false, autoRefreshToken: false },
    global: { fetch: backend.fetch },
  }) };
});

const businessId = "72a20001-4be0-46ae-92a3-000000000001";
const time = "2026-12-12T17:01:00.123456+00:00";
const idFor = (n: number) => "72a20002-4be0-46ae-92a3-" + n.toString().padStart(12, "0");
let host: HTMLDivElement;
let root: Root;
let cache: QueryClient;
let rows: GuestRequest[];
let readRequests: URL[];
let patches: URL[];
let services: { reservations: boolean; waitlist: boolean } | null;
let settingsWrites: { method: string; filter: string | null; body: unknown }[];

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  notifyManager.setScheduler(callback => callback());
  cache = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  rows = Array.from({ length: 22 }, (_, index) => ({
    id: idFor(index + 1), business_id: businessId, user_id: "guest-" + index, kind: "waitlist",
    guest_name: "Demande " + (index + 1), party_size: 2, requested_time: null,
    status: "pending", created_at: time,
  }));
  readRequests = [];
  patches = [];
  services = { reservations: false, waitlist: true };
  settingsWrites = [];
  backend.fetch.mockReset().mockImplementation(async (input: string, request: RequestInit) => {
    const url = new URL(input);
    if (url.pathname === "/rest/v1/businesses") return Response.json([{ id: businessId, name: "Commerce de recette", is_active: true }]);
    const filter = url.searchParams.get("business_id");
    if (url.pathname === "/rest/v1/guest_services" && (request.method === "PATCH" || request.method === "POST")) {
      const body = JSON.parse(String(request.body));
      settingsWrites.push({ method: request.method, filter, body });
      services = { reservations: false, waitlist: false, ...services, ...body };
      return Response.json({ business_id: businessId });
    }
    expect(filter).toBe("eq." + businessId);
    if (url.pathname === "/rest/v1/guest_services") return Response.json(services ? [{ business_id: businessId, ...services }] : []);
    expect(url.pathname).toBe("/rest/v1/guest_requests");
    if (request.method === "PATCH") {
      patches.push(url);
      return Response.json({ message: "Confirmation indisponible" }, { status: 503 });
    }
    readRequests.push(url);
    expect(url.searchParams.get("status")).toBe("in.(pending,accepted)");
    expect(url.searchParams.get("order")).toBe("created_at.asc,id.asc");
    const cursor = url.searchParams.get("or");
    let active = rows.filter(row => row.status === "pending" || row.status === "accepted");
    if (cursor) {
      expect(cursor).toBe(`(created_at.gt.${time},and(created_at.eq.${time},id.gt.${idFor(20)}))`);
      active = active.filter(row => row.id > idFor(20));
    }
    const offset = Number(url.searchParams.get("offset") ?? 0);
    return Response.json(active.slice(offset, offset + Number(url.searchParams.get("limit"))));
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  cache.clear();
  host.remove();
  notifyManager.setScheduler(callback => setTimeout(callback, 0));
  vi.unstubAllGlobals();
});

const headings = () => [...host.querySelectorAll("article h3")].map(item => item.textContent);
const button = (label: string) => [...host.querySelectorAll("button")].find(item => item.textContent?.trim() === label);
async function click(label: string) {
  const action = button(label);
  expect(action).toBeEnabled();
  await act(async () => action!.click());
}
async function open() {
  await act(async () => root.render(
    <QueryClientProvider client={cache}>
      <MemoryRouter initialEntries={["/merchant/guest-manager"]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <MerchantGuestManager />
      </MemoryRouter>
    </QueryClientProvider>,
  ));
  await vi.waitFor(() => expect(headings()).toHaveLength(20));
}

it.each([
  { field: "reservations", index: 0, before: true },
  { field: "waitlist", index: 1, before: false },
] as const)("modifie uniquement $field sur la fiche sélectionnée", async ({ field, index, before }) => {
  services = { reservations: true, waitlist: false };
  await open();
  const boxes = host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
  await vi.waitFor(() => expect(boxes[index]).toBeEnabled());
  expect(boxes[index].checked).toBe(before);
  const otherValue = boxes[1 - index].checked;
  await act(async () => boxes[index].click());
  await vi.waitFor(() => expect(boxes[index].checked).toBe(!before));
  expect(boxes[1 - index].checked).toBe(otherValue);
  expect(settingsWrites).toEqual([{ method: "PATCH", filter: "eq." + businessId, body: { [field]: !before } }]);
});

it("crée uniquement le réglage demandé si la fiche n’en a pas encore", async () => {
  services = null;
  await open();
  const waitlist = host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[1];
  await vi.waitFor(() => expect(waitlist).toBeEnabled());
  await act(async () => waitlist.click());
  await vi.waitFor(() => expect(waitlist).toBeChecked());
  expect(settingsWrites).toEqual([{ method: "POST", filter: null, body: { business_id: businessId, waitlist: true } }]);
});

it("keeps the next pending request after a customer cancels an earlier one", async () => {
  await open();
  expect(headings().at(-1)).toBe("Demande 20");
  rows[0] = { ...rows[0], status: "cancelled" };
  await click("Suivant");
  await vi.waitFor(() => expect(headings()).toEqual(["Demande 21", "Demande 22"]));
  expect(readRequests.at(-1)?.searchParams.has("offset")).toBe(false);
  expect(patches).toHaveLength(0);
});

it("re-reads the same pending request after an uncertain transition without resending it", async () => {
  await open();
  await click("Suivant");
  await vi.waitFor(() => expect(headings()).toEqual(["Demande 21", "Demande 22"]));
  const cursor = readRequests.at(-1)?.searchParams.get("or");
  await click("Accepter");

  await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Vérifiez son état."));
  expect(headings()).toEqual(["Demande 21", "Demande 22"]);
  expect(cursor).toContain(idFor(20));
  expect(readRequests.at(-1)?.searchParams.get("or")).toBe(cursor);
  expect(patches).toHaveLength(1);
  expect(patches[0].searchParams.get("id")).toBe("eq." + idFor(21));
  expect(patches[0].searchParams.get("status")).toBe("eq.pending");
});
