import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import EditAmenitiesModal from "@/components/merchant/info/EditAmenitiesModal";
import type { Tables } from "@/integrations/supabase/types";
import { emptyAttributes } from "@/lib/businessAttributes";
import { toJson } from "@/lib/json";

const fake = vi.hoisted(() => ({ fetch: vi.fn(), close: vi.fn(), saved: vi.fn(), toast: vi.fn(), owner: "merchant-recette" }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: fake.owner } }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: fake.toast }) }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://amenities-recette.example.invalid", "dummy-public-fixture-key", {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    global: { fetch: (...args) => fake.fetch(...args) },
  }) };
});

const listing = "f3090001-1397-4e87-b79d-000000000001";
const receiptOwner = "merchant-recette";
const legacy = "Wheelchair Accessible";
const business = {
  id: listing, owner_user_id: receiptOwner, attributes: toJson(emptyAttributes()), amenities: [],
} as Partial<Tables<"businesses">> as Tables<"businesses">;
const unavailable = "L’enregistrement des commodités n’a pas été confirmé.";
const readButton = "Vérifier les commodités enregistrées";
type Snapshot = { attributes: ReturnType<typeof emptyAttributes>; amenities: string[] };
const stored = (snapshot: Snapshot) => ({ id: listing, owner_user_id: receiptOwner, ...snapshot });
const exact = (): Snapshot => ({ attributes: { boolean: { [legacy]: true }, single: {}, multi: {} }, amenities: [legacy] });
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  vi.resetAllMocks();
  fake.owner = receiptOwner;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function open() {
  await act(async () => root.render(<EditAmenitiesModal open business={business} onClose={fake.close} onSaved={fake.saved} />));
}
const button = (text: string, area: ParentNode = host) =>
  [...area.querySelectorAll("button")].find(node => node.textContent?.trim() === text);
async function click(text: string, area: ParentNode = host) {
  const target = button(text, area);
  expect(target, text).toBeEnabled();
  await act(async () => target!.click());
}
const wheelRow = () => [...host.querySelectorAll("span")].find(node => node.textContent === legacy)!.parentElement!;
const methods = () => fake.fetch.mock.calls.map(([, request]) => request.method);
function assertSameListing(input: string) {
  const url = new URL(input);
  expect(url.pathname).toBe("/rest/v1/businesses");
  expect(url.searchParams.get("id")).toBe(`eq.${listing}`);
  expect(url.searchParams.get("owner_user_id")).toBe(`eq.${receiptOwner}`);
  expect(url.searchParams.get("select")).toBe("id,owner_user_id,attributes,amenities");
}

describe("Classic merchant amenities receipts", () => {
  it("never automatically repeats a lost autosave and confirms it only after an explicit scoped read", async () => {
    fake.fetch.mockImplementation(async (input: string, init: RequestInit) => {
      if (init.method === "PATCH") {
        await new Promise(resolve => setTimeout(resolve, 50));
        return Response.json({ message: "Réponse indisponible" }, { status: 503 });
      }
      assertSameListing(input);
      return Response.json([stored(exact())]);
    });
    await open();
    await click("Off");
    await click("Yes", wheelRow());
    for (let step = 0; step < 4; step++) {
      await act(async () => vi.advanceTimersByTimeAsync(500));
      await act(async () => vi.advanceTimersByTimeAsync(50));
    }
    expect(methods()).toEqual(["PATCH"]);
    expect(host.querySelector('[role="alert"]')).toHaveTextContent(unavailable);
    expect(button("Yes", wheelRow())).toHaveClass("bg-primary");
    expect(fake.saved).not.toHaveBeenCalled();
    expect(fake.close).not.toHaveBeenCalled();
    assertSameListing(fake.fetch.mock.calls[0][0]);
    expect(JSON.parse(fake.fetch.mock.calls[0][1].body)).toEqual(exact());

    await click(readButton);
    expect(methods()).toEqual(["PATCH", "GET"]);
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host).toHaveTextContent("Commodités enregistrées");
    expect(fake.saved).toHaveBeenCalledOnce();
    expect(fake.close).not.toHaveBeenCalled();
  });

  it("does not report an empty update as saved and requires a read before a deliberate retry", async () => {
    fake.fetch.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await open();
    await click("Yes", wheelRow());
    await click("Save");
    expect(fake.saved).not.toHaveBeenCalled();
    expect(fake.close).not.toHaveBeenCalled();
    expect(host.querySelector('[role="alert"]')).toHaveTextContent(unavailable);
    expect(button("Save")).toBeDisabled();
    fake.fetch.mockResolvedValueOnce(Response.json([stored({ attributes: emptyAttributes(), amenities: [] })]));
    await click(readButton);
    assertSameListing(fake.fetch.mock.calls[1][0]);
    expect(button("Yes", wheelRow())).toHaveClass("bg-primary");
    expect(methods()).toEqual(["PATCH", "GET"]);
    expect(fake.saved).not.toHaveBeenCalled();
    fake.fetch.mockResolvedValueOnce(Response.json(stored(exact())));
    await click("Save");
    expect(methods()).toEqual(["PATCH", "GET", "PATCH"]);
    expect(fake.saved).toHaveBeenCalledOnce();
    expect(fake.close).toHaveBeenCalledOnce();
  });

  it("requires both representations and does not reconcile a returned row for a different owner", async () => {
    fake.fetch.mockResolvedValueOnce(Response.json(stored({ ...exact(), amenities: [] })));
    await open();
    await click("Yes", wheelRow());
    await click("Save");
    expect(host.querySelector('[role="alert"]')).toHaveTextContent(unavailable);
    expect(fake.saved).not.toHaveBeenCalled();
    fake.fetch.mockResolvedValueOnce(Response.json([{ ...stored(exact()), owner_user_id: "another-fixture" }]));
    await click(readButton);
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de relire les commodités de cette fiche.");
    expect(button("Save")).toBeDisabled();
    expect(fake.saved).not.toHaveBeenCalled();
    expect(fake.close).not.toHaveBeenCalled();

    const canonicalized = { ...exact(), attributes: { multi: {}, single: {}, boolean: { [legacy]: true } } };
    fake.fetch.mockResolvedValueOnce(Response.json([stored(canonicalized)]));
    await click(readButton);
    expect(methods()).toEqual(["PATCH", "GET", "GET"]);
    for (const [input] of fake.fetch.mock.calls) assertSameListing(input);
    expect(fake.saved).toHaveBeenCalledOnce();
    expect(fake.close).toHaveBeenCalledOnce();
  });

  it("does not confirm an older write once a different read allows editing a new draft", async () => {
    const changed: Snapshot = { attributes: { boolean: { [legacy]: false }, single: {}, multi: {} }, amenities: [] };
    let reads = 0;
    let writes = 0;
    fake.fetch.mockImplementation(async (input: string, init: RequestInit) => {
      assertSameListing(input);
      if (init.method === "GET")
        return Response.json([stored(++reads === 1 ? { attributes: emptyAttributes(), amenities: [] } : exact())]);
      if (++writes === 1) return new Response(null, { status: 204 });
      expect(JSON.parse(String(init.body))).toEqual(changed);
      return Response.json(stored(changed));
    });
    await open();
    await click("Yes", wheelRow());
    await click("Save");
    await click(readButton);
    await click("No", wheelRow());
    const oldVerify = button(readButton);
    if (oldVerify && !oldVerify.disabled) await click(readButton);

    expect(button("No", wheelRow())).toHaveClass("bg-foreground");
    expect(button(readButton)).toBeUndefined();
    expect(methods()).toEqual(["PATCH", "GET"]);
    expect(fake.saved).not.toHaveBeenCalled();
    expect(fake.close).not.toHaveBeenCalled();
    await click("Save");
    expect(methods()).toEqual(["PATCH", "GET", "PATCH"]);
    expect(fake.saved).toHaveBeenCalledOnce();
    expect(fake.close).toHaveBeenCalledOnce();
  });
});
