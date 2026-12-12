import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AddReview from "@/pages/AddReview";

const fixture = vi.hoisted(() => ({ fetch: vi.fn(), toast: vi.fn(), score: vi.fn(), nearby: vi.fn(), viewer: { id: "" } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: fixture.viewer, loading: false }) }));
vi.mock("@/hooks/useNearbyBusinesses", () => ({ useNearbyBusinesses: fixture.nearby }));
vi.mock("@/hooks/useReviewTrust", () => ({ useReviewTrust: () => ({ submitReviewForScoring: fixture.score }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: fixture.toast }) }));
vi.mock("@/components/BottomNav", () => ({ default: () => null }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://recette.invalid", "fixture-public-key", {
    auth: { persistSession: false }, global: { fetch: fixture.fetch },
  }) };
});

const alpha = { id: "f47229f7-c769-4e56-8184-581dfe3c744e", name: "Commerce Alpha", address: "Rue de Recette", image_url: null };
const bravo = { id: "22fcdfd7-15ff-4772-9a65-a946053a349c", name: "Commerce Bravo", address: "Avenue de Recette", image_url: null };
const account = "5ccfba2f-c005-4987-84c7-413f25b00041";
const otherAccount = "e446b6c8-9751-4d20-a409-af42cd0112f0";
const reviewId = "6d7c5831-409c-4288-86f9-bf87703229c6";
const expected = { business_id: alpha.id, user_id: account, rating: 4, body: "Une expérience de recette." };
const receipt = { id: reviewId, ...expected };
const verifyLabel = "Relire mon avis";
const notice = "L’enregistrement de votre avis n’a pas été confirmé.";
let host: HTMLDivElement;
let root: Root;
const action = (text: string) => [...host.querySelectorAll("button")].find(node => node.textContent?.trim() === text);
const textarea = () => host.querySelector("textarea");
const methods = () => fixture.fetch.mock.calls.map(([, init]) => init.method as string);

function Destination() {
  const location = useLocation();
  return <h1>Fiche en recette {location.pathname}{location.search}</h1>;
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fixture.viewer = { id: account };
  fixture.fetch.mockReset();
  fixture.toast.mockReset();
  fixture.score.mockReset();
  fixture.nearby.mockReturnValue({ businesses: [alpha, bravo], loading: false, error: null, refresh: vi.fn() });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function open() {
  await act(async () => root.render(
    <MemoryRouter initialEntries={["/add-review"]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Routes>
        <Route path="/add-review" element={<AddReview />} />
        <Route path="/business/:id" element={<Destination />} />
      </Routes>
    </MemoryRouter>,
  ));
}

async function press(label: string) {
  const button = action(label);
  expect(button, label).toBeEnabled();
  await act(async () => button!.click());
}

async function prepare(place = alpha, body = expected.body) {
  const listing = [...host.querySelectorAll("button")].find(button => button.textContent?.includes(place.name));
  expect(listing).toBeEnabled();
  await act(async () => listing!.click());
  await press("4");
  const field = textarea();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, body);
    field!.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function request(index: number) {
  const [url, init] = fixture.fetch.mock.calls[index] as [string, RequestInit];
  const target = new URL(url);
  expect(target.origin).toBe("https://recette.invalid");
  expect(target.pathname).toBe("/rest/v1/reviews");
  expect(target.searchParams.get("select")).toBe("id,business_id,user_id,rating,body");
  return { target, init };
}

function assertUnconfirmed() {
  expect(host.querySelector("h1")).toHaveTextContent("Ajouter un avis");
  expect(textarea()).toHaveValue(expected.body);
  expect(host.querySelector("[role=alert]")).toHaveTextContent(notice);
  expect(action("Publier")).toBeDisabled();
  expect(action(verifyLabel)).toBeEnabled();
  expect(fixture.toast).not.toHaveBeenCalled();
  expect(fixture.score).not.toHaveBeenCalled();
}

describe("reçu de soumission d’un avis Classic", () => {
  it.each([
    ["HTTP 204", () => new Response(null, { status: 204 })],
    ["mauvaise fiche", () => Response.json({ ...receipt, business_id: bravo.id }, { status: 201 })],
    ["autre auteur", () => Response.json({ ...receipt, user_id: otherAccount }, { status: 201 })],
    ["ancien contenu", () => Response.json({ ...receipt, rating: 1, body: "Autre texte" }, { status: 201 })],
  ] as const)("does not announce publication or lose the draft with %s", async (_label, result) => {
    fixture.fetch.mockResolvedValue(result());
    await open();
    await prepare();
    await press("Publier");
    assertUnconfirmed();
    expect(methods()).toEqual(["POST"]);
  });

  it("rereads only the same account and listing after an ambiguous submission, and confirms only the recorded state", async () => {
    fixture.fetch.mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(Response.json({ message: "Indisponible en recette" }, { status: 503 }))
      .mockResolvedValueOnce(Response.json([{ ...receipt, user_id: otherAccount }]))
      .mockResolvedValueOnce(Response.json([receipt]));
    await open();
    await prepare();
    await press("Publier");
    assertUnconfirmed();
    await press(verifyLabel);
    assertUnconfirmed();
    await press(verifyLabel);
    assertUnconfirmed();
    await press(verifyLabel);
    expect(host.querySelector("h1")).toHaveTextContent(`/business/${alpha.id}?tab=reviews`);
    expect(fixture.toast).toHaveBeenCalledExactlyOnceWith({
      title: "Avis enregistré", description: "L’avis enregistré correspond à votre saisie.",
    });
    expect(fixture.score).not.toHaveBeenCalled();
    expect(methods()).toEqual(["POST", "GET", "GET", "GET"]);
    for (const index of [1, 2, 3]) {
      const { target, init } = request(index);
      expect(init.body).toBeUndefined();
      expect(target.searchParams.get("business_id")).toBe("eq." + alpha.id);
      expect(target.searchParams.get("user_id")).toBe("eq." + account);
      expect(target.searchParams.get("limit")).toBe("2");
    }
  });

  it("keeps the draft and sends nothing further when a scoped reread finds different values", async () => {
    fixture.fetch.mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(Response.json([{ ...receipt, body: "Texte précédent" }]));
    await open();
    await prepare();
    await press("Publier");
    await press(verifyLabel);
    expect(host.querySelector("h1")).toHaveTextContent("Ajouter un avis");
    expect(textarea()).toHaveValue(expected.body);
    expect(action("Publier")).toBeEnabled();
    expect(fixture.score).not.toHaveBeenCalled();
    expect(fixture.toast).not.toHaveBeenCalled();
    expect(methods()).toEqual(["POST", "GET"]);
  });

  it("still scores and opens the exact listing once for a complete direct receipt", async () => {
    fixture.fetch.mockResolvedValueOnce(Response.json(receipt, { status: 201 }));
    await open();
    await prepare();
    const publish = action("Publier");
    expect(publish).toBeEnabled();
    await act(async () => { publish!.click(); publish!.click(); });
    expect(host.querySelector("h1")).toHaveTextContent(`/business/${alpha.id}?tab=reviews`);
    expect(fixture.toast).toHaveBeenCalledExactlyOnceWith({ title: "Avis enregistré" });
    expect(fixture.score).toHaveBeenCalledExactlyOnceWith(reviewId);
    expect(methods()).toEqual(["POST"]);
    const { target, init } = request(0);
    expect(target.searchParams.get("on_conflict")).toBe("business_id,user_id");
    expect(JSON.parse(String(init.body))).toEqual(expected);
  });

  it.each(["write", "reread"] as const)("drops a delayed %s response after a normal account change", async phase => {
    let finish!: (response: Response) => void;
    if (phase === "reread") fixture.fetch.mockResolvedValueOnce(new Response(null, { status: 204 }));
    fixture.fetch.mockReturnValueOnce(new Promise<Response>(resolve => { finish = resolve; }));
    await open();
    await prepare();
    await press("Publier");
    if (phase === "reread") await press(verifyLabel);
    const sentMethods = phase === "reread" ? ["POST", "GET"] : ["POST"];
    await vi.waitFor(() => expect(methods()).toEqual(sentMethods));
    const signal = (fixture.fetch.mock.calls.at(-1)![1] as RequestInit).signal;
    fixture.viewer = { id: otherAccount };
    await open();
    if (!textarea()) await prepare(bravo, "Brouillon du nouveau compte.");
    await act(async () => finish(phase === "reread" ? Response.json([receipt]) : Response.json(receipt, { status: 201 })));
    expect(host.querySelector("h1")).toHaveTextContent("Ajouter un avis");
    expect(textarea()).toHaveValue("Brouillon du nouveau compte.");
    expect(signal?.aborted).toBe(true);
    expect(fixture.score).not.toHaveBeenCalled();
    expect(fixture.toast).not.toHaveBeenCalled();
    expect(methods()).toEqual(sentMethods);
  });
});
