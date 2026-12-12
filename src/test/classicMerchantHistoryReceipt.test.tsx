import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import EditHistoryModal from "@/components/merchant/info/EditHistoryModal";
import type { Tables } from "@/integrations/supabase/types";

const account = "7c186148-4881-41a0-888e-87ad09f7524b";
const otherAccount = "a156e61d-9a85-4950-7195-53685d2f81de";
const fake = vi.hoisted(() => ({
  fetch: vi.fn(), saved: vi.fn(), close: vi.fn(), user: null as { id: string } | null,
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: fake.user, loading: false }) }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://recette.invalid", "fixture-public-key", {
    auth: { persistSession: false }, global: { fetch: fake.fetch },
  }) };
});

const place = {
  id: "f47229f7-c769-4e56-8184-581dfe3c744e", owner_user_id: account,
  founding_year: 1980, business_history: "Récit déjà enregistré.", updated_at: "2026-12-10T12:21:00.001231Z",
} as Tables<"businesses">;
const newStory = "Nouveau récit saisi dans la fenêtre.";
const newYear = 1995;
const newRevision = "2026-12-10T12:21:00.001233Z";
const savedRow = { ...place, updated_at: newRevision, founding_year: newYear, business_history: newStory };
const historyColumns = "id,owner_user_id,updated_at,founding_year,business_history";
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.resetAllMocks();
  fake.user = { id: account };
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function render(business = place) {
  await act(async () => root.render(<EditHistoryModal open business={business} onSaved={fake.saved} onClose={fake.close} />));
}

const yearInput = () => document.querySelector<HTMLInputElement>('input[type="number"]')!;
const storyInput = () => document.querySelector("textarea")!;
const verifyButton = () => Array.from(document.querySelectorAll("button")).find(
  button => button.textContent === "Vérifier l’historique enregistré",
);
const submitButton = () => document.querySelector<HTMLButtonElement>('button[type="submit"]')!;
const alert = () => document.querySelector('[role="alert"]');

async function fill(year = String(newYear), story = newStory) {
  const number = yearInput();
  const text = storyInput();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(number, year);
    number.dispatchEvent(new Event("input", { bubbles: true }));
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(text, story);
    text.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function save() {
  const form = document.querySelector("form")!;
  await act(async () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
}

function requestAt(index: number, method: string, revision?: string) {
  const [raw, init] = fake.fetch.mock.calls[index] as [string, RequestInit];
  const url = new URL(raw);
  expect(url.pathname).toBe("/rest/v1/businesses");
  expect(url.searchParams.get("id")).toBe("eq." + place.id);
  expect(url.searchParams.get("owner_user_id")).toBe("eq." + account);
  expect(url.searchParams.get("select")).toBe(historyColumns);
  expect(url.searchParams.get("updated_at")).toBe(revision ? "eq." + revision : null);
  expect(init.method).toBe(method);
  return init;
}

function expectDraftLocked() {
  expect(fake.saved).not.toHaveBeenCalled();
  expect(fake.close).not.toHaveBeenCalled();
  expect(yearInput()).toHaveValue(newYear);
  expect(storyInput()).toHaveValue(newStory);
  expect(submitButton()).toBeDisabled();
  expect(verifyButton()).toBeEnabled();
  expect(alert()).toHaveTextContent("L’enregistrement de l’historique n’a pas été confirmé.");
}

it("retains the draft on an empty 204 and confirms only a matching explicit owner read", async () => {
  fake.fetch.mockResolvedValueOnce(new Response(null, { status: 204 }));
  await render();
  await fill();
  await save();
  expectDraftLocked();
  expect(fake.fetch).toHaveBeenCalledTimes(1);
  expect(JSON.parse(String(requestAt(0, "PATCH", place.updated_at).body))).toEqual({
    founding_year: newYear, business_history: newStory,
  });
  await save();
  expect(fake.fetch).toHaveBeenCalledTimes(1);
  fake.fetch.mockResolvedValueOnce(Response.json([savedRow]));
  await act(async () => verifyButton()!.click());
  requestAt(1, "GET");
  expect(fake.fetch).toHaveBeenCalledTimes(2);
  expect(fake.saved).toHaveBeenCalledOnce();
  expect(fake.close).toHaveBeenCalledOnce();
});

it("confirms the exact matching receipt and preserves blank fields as null", async () => {
  fake.fetch.mockResolvedValueOnce(Response.json({ ...savedRow, founding_year: null, business_history: null }));
  await render();
  await fill("", "  ");
  await save();
  expect(JSON.parse(String(requestAt(0, "PATCH", place.updated_at).body))).toEqual({
    founding_year: null, business_history: null,
  });
  expect(fake.saved).toHaveBeenCalledOnce();
  expect(fake.close).toHaveBeenCalledOnce();
  expect(fake.fetch).toHaveBeenCalledTimes(1);
});

it("keeps editing after a differing exact read and uses its full revision for the next explicit submit", async () => {
  fake.fetch.mockResolvedValueOnce(Response.json({ message: "Indisponible" }, { status: 503 }));
  await render();
  await fill();
  await save();
  expectDraftLocked();

  fake.fetch.mockResolvedValueOnce(Response.json([{ ...place, updated_at: newRevision }]));
  await act(async () => verifyButton()!.click());
  requestAt(1, "GET");
  expect(fake.fetch).toHaveBeenCalledTimes(2);
  expect(fake.saved).not.toHaveBeenCalled();
  expect(fake.close).not.toHaveBeenCalled();
  expect(storyInput()).toHaveValue(newStory);
  expect(alert()).toHaveTextContent("L’historique relu est différent.");
  expect(submitButton()).toBeEnabled();

  fake.fetch.mockResolvedValueOnce(Response.json(savedRow));
  await save();
  requestAt(2, "PATCH", newRevision);
  expect(fake.fetch).toHaveBeenCalledTimes(3);
  expect(fake.saved).toHaveBeenCalledOnce();
});

it.each([
  { id: "8c9bfd00-00a0-4a2f-8748-03efe1928787" },
  { owner_user_id: otherAccount },
  { founding_year: 1994 },
  { business_history: undefined },
])("does not confirm a mismatched write receipt (%o)", async fields => {
  fake.fetch.mockResolvedValueOnce(Response.json({ ...savedRow, ...fields }));
  await render();
  await fill();
  await save();
  expectDraftLocked();
  expect(fake.fetch).toHaveBeenCalledTimes(1);
});

it("keeps the draft locked when a deliberate read fails or has no exact owner receipt", async () => {
  fake.fetch.mockResolvedValueOnce(new Response(null, { status: 204 }));
  await render();
  await fill();
  await save();
  fake.fetch.mockResolvedValueOnce(Response.json({ message: "Indisponible" }, { status: 503 }));
  await act(async () => verifyButton()!.click());
  requestAt(1, "GET");
  expectDraftLocked();
  fake.fetch.mockResolvedValueOnce(Response.json([{ ...savedRow, owner_user_id: otherAccount }]));
  await act(async () => verifyButton()!.click());
  requestAt(2, "GET");
  expectDraftLocked();
  expect(fake.fetch).toHaveBeenCalledTimes(3);
});

it.each(["account", "listing"])("ignores a late receipt after the %s changes", async scope => {
  fake.fetch.mockResolvedValueOnce(new Response(null, { status: 204 }));
  await render();
  await fill();
  await save();
  let resolveRead!: (response: Response) => void;
  fake.fetch.mockReturnValueOnce(new Promise<Response>(resolve => { resolveRead = resolve; }));
  await act(async () => verifyButton()!.click());
  const { signal } = requestAt(1, "GET");
  expect(signal?.aborted).toBe(false);

  if (scope === "account") {
    fake.user = { id: otherAccount };
    await render();
    expect(document.querySelector("form")).toBeNull();
  } else {
    await render({ ...place, id: "8c9bfd00-00a0-4a2f-8748-03efe1928787", business_history: "Récit d’une autre fiche." });
    expect(storyInput()).toHaveValue("Récit d’une autre fiche.");
  }
  expect(signal?.aborted).toBe(true);
  await act(async () => resolveRead(Response.json([savedRow])));
  expect(fake.saved).not.toHaveBeenCalled();
  expect(fake.close).not.toHaveBeenCalled();
  expect(fake.fetch).toHaveBeenCalledTimes(2);
});

it("keeps the existing year bounds without sending a fractional year", async () => {
  await render();
  await fill("1995.5");
  await save();
  expect(alert()).toHaveTextContent("Entrez une année de fondation");
  expect(storyInput()).toHaveValue(newStory);
  expect(fake.fetch).not.toHaveBeenCalled();
  expect(fake.saved).not.toHaveBeenCalled();
});

it("does not confirm an old PATCH after leaving and returning to the same listing", async () => {
  await render();
  await fill();
  let resolveWrite!: (response: Response) => void;
  fake.fetch.mockReturnValueOnce(new Promise<Response>(resolve => { resolveWrite = resolve; }));
  await save();
  const { signal } = requestAt(0, "PATCH", place.updated_at);
  await render({ ...place, id: "8c9bfd00-00a0-4a2f-8748-03efe1928787" });
  await render();
  expect(signal?.aborted).toBe(true);
  await act(async () => resolveWrite(Response.json(savedRow)));
  expect(fake.saved).not.toHaveBeenCalled();
  expect(fake.close).not.toHaveBeenCalled();
  expect(fake.fetch).toHaveBeenCalledTimes(1);
  expect(storyInput()).toHaveValue(place.business_history);
});
