import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import GuestRequests from "@/components/business/GuestRequests";
import type { GuestRequest } from "@/lib/guestRequests";

const fake = vi.hoisted(() => ({ fetch: vi.fn(), user: { id: "72a20001-4be0-46ae-92a3-000000000004" } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: fake.user }) }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://reception-recette.example.invalid", "fake-test-key", {
    auth: { persistSession: false, detectSessionInUrl: false, autoRefreshToken: false },
    global: { fetch: fake.fetch },
  }) };
});

const businessId = "72a20001-4be0-46ae-92a3-000000000001";
const waitId = "72a20001-4be0-46ae-92a3-000000000002";
const reservationId = "72a20001-4be0-46ae-92a3-000000000003";
const reservationName = "Réservation de recette";
const requestedTime = "2027-01-15T18:30";
const savedTime = requestedTime + ":00";
const uncertainMessage = "La demande n’a pas été confirmée.";
const retry = "Relire ma demande";
const foundMessage = "Une demande correspondante est déjà enregistrée.";
const savedReservation: GuestRequest = {
  id: reservationId, business_id: businessId, user_id: fake.user.id, kind: "reservation",
  guest_name: reservationName, party_size: 4, requested_time: savedTime,
  status: "pending", created_at: "2026-12-02T17:01:00Z",
};
let host: HTMLDivElement;
let root: Root;
let cache: QueryClient;
let rows: GuestRequest[];
let rejectCancellation: boolean;
let written: { method: string; url: URL; body: object }[];
let recoveryReads: URL[];
let creationReceipt: (created: GuestRequest) => Response;
let recoveryReceipt: (found: GuestRequest[]) => Response;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  notifyManager.setScheduler(callback => callback());
  cache = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  rows = [{
    id: waitId, business_id: businessId, user_id: fake.user.id, kind: "waitlist",
    guest_name: "Attente de recette", party_size: 2, requested_time: null,
    status: "pending", created_at: "2026-12-02T17:00:00Z",
  }];
  rejectCancellation = false;
  written = [];
  recoveryReads = [];
  creationReceipt = created => {
    rows.push(created);
    return Response.json(created, { status: 201 });
  };
  recoveryReceipt = found => Response.json(found);
  fake.fetch.mockReset().mockImplementation(async (input: string, request: RequestInit) => {
    const url = new URL(input);
    if (url.pathname === "/rest/v1/guest_services") {
      expect(request.method).toBe("GET");
      expect(url.searchParams.get("business_id")).toBe("eq." + businessId);
      return Response.json([{ business_id: businessId, reservations: true, waitlist: true }]);
    }
    expect(url.pathname).toBe("/rest/v1/guest_requests");
    if (request.method === "GET") {
      expect(url.searchParams.get("business_id")).toBe("eq." + businessId);
      expect(url.searchParams.get("user_id")).toBe("eq." + fake.user.id);
      const active = url.searchParams.get("status") === "in.(pending,accepted)";
      const scopedKind = url.searchParams.get("kind");
      if (scopedKind !== null) {
        recoveryReads.push(url);
        expect(active).toBe(true);
        expect(scopedKind).toBe("eq.reservation");
        return recoveryReceipt(rows.filter(item => item.kind === "reservation" && ["pending", "accepted"].includes(item.status)));
      }
      return Response.json(rows.filter(item => ["pending", "accepted"].includes(item.status) === active));
    }
    const body = JSON.parse(String(request.body));
    written.push({ method: request.method!, url, body });
    if (request.method === "PATCH") {
      if (rejectCancellation) return Response.json({ message: "Confirmation indisponible" }, { status: 503 });
      rows[0] = { ...rows[0], status: "cancelled" };
      return Response.json({ id: waitId, status: "cancelled" });
    }
    expect(request.method).toBe("POST");
    return creationReceipt({
      ...savedReservation, ...body, requested_time: body.requested_time ? body.requested_time + ":00" : null,
    });
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  cache.clear();
  host.remove();
  notifyManager.setScheduler(callback => setTimeout(callback, 0));
  vi.unstubAllGlobals();
});

async function open() {
  await act(async () => root.render(
    <QueryClientProvider client={cache}>
      <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <GuestRequests businessId={businessId} />
      </MemoryRouter>
    </QueryClientProvider>,
  ));
}
const button = (label: string) => [...host.querySelectorAll("button")].find(node => node.textContent?.trim() === label);
const dateInput = () => host.querySelector<HTMLInputElement>('input[type="datetime-local"]');
async function click(label: string) {
  const target = button(label);
  expect(target).toBeEnabled();
  await act(async () => target!.click());
}
async function setInput(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function draftReservation() {
  await click("Demander une réservation");
  await setInput(host.querySelector<HTMLInputElement>("form input")!, reservationName);
  await setInput(host.querySelector<HTMLInputElement>('input[type="number"]')!, "4");
  await setInput(dateInput()!, requestedTime);
}

function expectReservationDraft() {
  expect(dateInput()).toHaveValue(requestedTime);
  expect(host.querySelector("form input")).toHaveValue(reservationName);
  expect(host.querySelector('input[type="number"]')).toHaveValue(4);
}

describe("Classic reservation and waitlist form separation", () => {
  it("keeps the independent reservation draft when the existing waitlist request is cancelled", async () => {
    await open();
    await draftReservation();
    await click("Annuler ma demande");

    expect(dateInput()).toHaveValue(requestedTime);
    expect(host.querySelector("form input")).toHaveValue(reservationName);
    expect(host.querySelector('input[type="number"]')).toHaveValue(4);
    expect(host).toHaveTextContent("Liste d’attente · 2 pers. · Annulée");
    expect(written.map(({ method, body }) => [method, body])).toEqual([["PATCH", { status: "cancelled" }]]);
    expect(Object.fromEntries(written[0].url.searchParams)).toMatchObject({
      business_id: "eq." + businessId, id: "eq." + waitId, status: "eq.pending",
    });
  });

  it("still closes the reservation form on its own successful submission", async () => {
    await open();
    await draftReservation();
    await click("Envoyer la demande");

    expect(host.querySelector("form")).toBeNull();
    expect(host).toHaveTextContent("Réservation · 4 pers. · 2027-01-15 18:30 · En attente");
    expect(host).toHaveTextContent("Liste d’attente · 2 pers. · En attente");
    expect(written.map(({ method, body }) => [method, body])).toEqual([["POST", {
      business_id: businessId, kind: "reservation", guest_name: reservationName, party_size: 4, requested_time: requestedTime,
    }]]);
  });

  it("keeps a reservation with no 204 receipt until an exact manual read observes the matching request", async () => {
    creationReceipt = () => new Response(null, { status: 204 });
    await open();
    await draftReservation();
    await click("Envoyer la demande");

    expectReservationDraft();
    expect(host.querySelector('[role="alert"]')).toHaveTextContent(uncertainMessage);
    expect(button("Envoyer la demande")).toBeDisabled();
    expect(recoveryReads).toEqual([]);
    expect(written.map(write => write.method)).toEqual(["POST"]);

    rows.push({ ...savedReservation, status: "accepted" });
    await click(retry);
    await vi.waitFor(() => expect(host).toHaveTextContent(foundMessage));
    expect(host).toHaveTextContent("Réservation · 4 pers. · 2027-01-15 18:30 · Acceptée");
    expect(recoveryReads).toHaveLength(1);
    expect(Object.fromEntries(recoveryReads[0].searchParams)).toMatchObject({
      business_id: "eq." + businessId, user_id: "eq." + fake.user.id,
      kind: "eq.reservation", status: "in.(pending,accepted)",
    });
    expect(written.map(write => write.method)).toEqual(["POST"]);
  });

  it.each([
    { user_id: "72a20001-4be0-46ae-92a3-000000000005" },
    { business_id: "72a20001-4be0-46ae-92a3-000000000006" },
    { party_size: 5 },
    { requested_time: "2027-01-16T18:30:00" },
    { status: "cancelled" },
  ])("keeps the draft when the reservation receipt echoes divergent fields %j", async overridden => {
    creationReceipt = created => Response.json({ ...created, ...overridden }, { status: 201 });
    await open();
    await draftReservation();
    await click("Envoyer la demande");
    expectReservationDraft();
    expect(host.querySelector('[role="alert"]')).toHaveTextContent(uncertainMessage);
    expect(button("Envoyer la demande")).toBeDisabled();
    expect(button(retry)).toBeEnabled();
    expect(recoveryReads).toHaveLength(0);
    expect(written.map(write => write.method)).toEqual(["POST"]);
  });

  it("keeps the reservation locked after an unavailable recheck or a different existing request", async () => {
    creationReceipt = () => new Response(null, { status: 204 });
    recoveryReceipt = () => Response.json({ message: "Lecture indisponible" }, { status: 503 });
    await open();
    await draftReservation();
    await click("Envoyer la demande");
    await click(retry);
    expectReservationDraft();
    expect(button(retry)).toBeEnabled();
    expect(button("Envoyer la demande")).toBeDisabled();
    expect(host).not.toHaveTextContent(foundMessage);

    const otherRequest = { ...savedReservation, guest_name: "Autre nom", party_size: 3, status: "accepted" as const };
    rows.push(otherRequest);
    recoveryReceipt = () => Response.json([otherRequest]);
    await click(retry);
    expectReservationDraft();
    expect(button("Envoyer la demande")).toBeDisabled();
    expect(host).not.toHaveTextContent(foundMessage);
    const activeReservation = [...host.querySelectorAll("p")].find(row =>
      row.textContent?.includes("Réservation · 3 pers. · 2027-01-15 18:30 · Acceptée"));
    expect(activeReservation).toBeInTheDocument();
    const cancelReservation = activeReservation?.parentElement?.querySelector("button");
    expect(cancelReservation).toHaveTextContent("Annuler ma demande");
    expect(cancelReservation).toBeEnabled();
    await act(async () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(written.map(write => write.method)).toEqual(["POST"]);
    expect(recoveryReads).toHaveLength(2);
  });

  it("restores the editable reservation after a successful empty read", async () => {
    creationReceipt = () => new Response(null, { status: 204 });
    await open();
    await draftReservation();
    await click("Envoyer la demande");
    expect(button("Envoyer la demande")).toBeDisabled();
    await click(retry);
    await vi.waitFor(() => expect(host).toHaveTextContent("Aucune demande active n’a été retrouvée."));
    expectReservationDraft();
    expect(host.querySelector("form input")).toBeEnabled();
    expect(button("Envoyer la demande")).toBeEnabled();
    expect(written.map(write => write.method)).toEqual(["POST"]);
    expect(recoveryReads).toHaveLength(1);
  });

  it("leaves the reservation editable after a definite 403 refusal", async () => {
    creationReceipt = () => Response.json({ code: "42501", message: "Écriture refusée" }, { status: 403 });
    await open();
    await draftReservation();
    await click("Envoyer la demande");
    expectReservationDraft();
    expect(host.querySelector('[role="alert"]')).toBeInTheDocument();
    expect(button(retry)).toBeUndefined();
    expect(button("Envoyer la demande")).toBeEnabled();
    const name = host.querySelector<HTMLInputElement>("form input")!;
    expect(name).toBeEnabled();
    await setInput(name, "Autre nom pour la réservation");
    expect(name).toHaveValue("Autre nom pour la réservation");
    expect(written.map(write => write.method)).toEqual(["POST"]);
    expect(recoveryReads).toEqual([]);
  });

  it("describes a refused cancellation as such, not as a reservation submission error", async () => {
    rejectCancellation = true;
    await open();
    await draftReservation();
    await click("Annuler ma demande");

    expect(host.querySelector('[role="alert"]')).toHaveTextContent("L’annulation n’a pas été confirmée.");
    expect(host).not.toHaveTextContent("Vérifiez la date");
    expect(dateInput()).toHaveValue(requestedTime);
    expect(host).toHaveTextContent("Liste d’attente · 2 pers. · En attente");
    expect(written.map(({ method }) => method)).toEqual(["PATCH"]);
  });
});
