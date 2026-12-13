import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminReviews from "@/pages/admin/AdminReviews";

const fixture = vi.hoisted(() => ({ request: vi.fn(), toast: vi.fn(), confirm: vi.fn(), account: "qa-admin" }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://test.invalid", "fixture-public-key", {
    auth: { persistSession: false }, global: { fetch: fixture.request },
  }) };
});
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: fixture.account } }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: fixture.toast }) }));
vi.mock("@/components/admin/AdminLayout", () => ({ default: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));

const review = { id: "63e30730-93e0-402d-b456-c8a5c7e5caba", moderation_status: "visible", rating: 3,
  body: "Avis de recette toujours présent", created_at: "2026-11-28", updated_at: "2026-11-29T02:07:33+00:00",
  business_id: "qa-business", user_id: "qa-reviewer", hidden_reason: null };
const methods = () => fixture.request.mock.calls.map(([, options]: [string, RequestInit]) => options.method);
const removeButton = () => [...host.querySelectorAll("button")].find(el => el.textContent?.trim() === "Supprimer");
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("confirm", fixture.confirm);
  fixture.confirm.mockReturnValue(true);
  fixture.account = "qa-admin";
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function serve(remove: () => Response | Promise<Response>, getRows = () => [review]) {
  fixture.request.mockImplementation(async (url: string, options: RequestInit) => {
    expect(new URL(url).pathname).toBe("/rest/v1/reviews");
    if (options.method === "GET") return Response.json(getRows());
    expect(options.method).toBe("DELETE");
    return remove();
  });
}
async function open() {
  await act(async () => root.render(<AdminReviews />));
  expect(removeButton()).toBeEnabled();
}
async function remove() { await act(async () => removeButton()!.click()); }
const success = { title: "Avis supprimé" };

describe("reçu de suppression d’un avis Classic", () => {
  it("does not report deletion on an HTTP 204 when the row remains visible", async () => {
    serve(() => new Response(null, { status: 204 }));
    await open();
    await remove();
    expect(methods()).toEqual(["GET", "DELETE", "GET"]);
    expect(host).toHaveTextContent(review.body);
    expect(fixture.toast).not.toHaveBeenCalledWith(success);
    expect(fixture.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Suppression non confirmée", variant: "destructive" }));
  });

  it.each([
    ["wrong row", () => Response.json({ id: "0b8b479c-3724-4505-9c70-79bf10c5e491" })],
    ["failed HTTP", () => Response.json({ message: "Lecture de recette indisponible" }, { status: 503 })],
    ["lost transport", () => Promise.reject(new TypeError("Recette : réponse perdue"))],
  ])("reads again without replay or a success on %s", async (_label, response) => {
    serve(response);
    await open();
    await remove();
    expect(methods()).toEqual(["GET", "DELETE", "GET"]);
    expect(fixture.toast).not.toHaveBeenCalledWith(success);
    expect(fixture.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Suppression non confirmée", variant: "destructive" }));
  });

  it("confirms only the returned exact ID and protects the displayed revision", async () => {
    let deleted = false;
    serve(() => { deleted = true; return Response.json({ id: review.id }); }, () => deleted ? [] : [review]);
    await open();
    await remove();
    expect(methods()).toEqual(["GET", "DELETE", "GET"]);
    const [rawUrl, request] = fixture.request.mock.calls[1] as [string, RequestInit];
    const params = new URL(rawUrl).searchParams;
    expect(params.get("id")).toBe(`eq.${review.id}`);
    expect(params.get("updated_at")).toBe(`eq.${review.updated_at}`);
    expect(params.get("select")).toBe("id");
    expect(new Headers(request.headers).get("prefer")).toContain("return=representation");
    expect(fixture.toast).toHaveBeenCalledExactlyOnceWith(success);
    expect(host).not.toHaveTextContent(review.body);
  });

  it("keeps the explicit confirmation and ignores another click while the outcome is pending", async () => {
    let respond!: (response: Response) => void;
    const response = new Promise<Response>(resolve => { respond = resolve; });
    serve(() => response);
    await open();
    fixture.confirm.mockReturnValueOnce(false);
    await remove();
    expect(methods()).toEqual(["GET"]);
    expect(fixture.confirm).toHaveBeenLastCalledWith("Supprimer définitivement cet avis ?");
    await remove();
    expect(removeButton()).toBeDisabled();
    await remove();
    expect(fixture.confirm).toHaveBeenCalledTimes(2);
    expect(methods()).toEqual(["GET", "DELETE"]);
    await act(async () => respond(new Response(null, { status: 204 })));
    expect(methods()).toEqual(["GET", "DELETE", "GET"]);
    expect(removeButton()).toBeEnabled();
  });

  it("never shows a late receipt or starts another read after the reviewing account changes", async () => {
    let respond!: (response: Response) => void;
    const pending = new Promise<Response>(resolve => { respond = resolve; });
    serve(() => pending);
    await open();
    await remove();
    fixture.account = "qa-second-admin";
    await act(async () => root.render(<AdminReviews />));
    expect(methods()).toEqual(["GET", "DELETE", "GET"]);
    await act(async () => respond(Response.json({ id: review.id })));
    expect(methods()).toEqual(["GET", "DELETE", "GET"]);
    expect(fixture.toast).not.toHaveBeenCalled();
    expect(host).toHaveTextContent(review.body);
    expect(removeButton()).toBeEnabled();
  });
});

describe("pagination des avis administrateur Classic", () => {
  it("charge un avis au-delà de la première page et relit le même curseur après un échec", async () => {
    const time = "2026-11-28T12:00:00.123456+00:00";
    const rows = Array.from({ length: 151 }, (_, index) => ({
      ...review,
      id: `63e30730-93e0-402d-b456-${String(151 - index).padStart(12, "0")}`,
      body: `Avis de recette numéro ${index + 1}`,
      created_at: time,
    }));
    let readOlder = 0;
    const seen: URL[] = [];
    fixture.request.mockImplementation(async (address: string, request: RequestInit) => {
      const url = new URL(address);
      expect(url.pathname).toBe("/rest/v1/reviews");
      expect(request.method).toBe("GET");
      seen.push(url);
      const cursor = url.searchParams.get("or");
      if (!cursor) return Response.json(rows.slice(0, Number(url.searchParams.get("limit"))));
      if (++readOlder === 1) return Response.json({ message: "Lecture indisponible" }, { status: 503 });
      return Response.json(rows.slice(150));
    });
    const button = (label: string) => [...host.querySelectorAll("button")].find(el => el.textContent?.trim() === label);

    await open();
    expect(host).not.toHaveTextContent(rows[150].body);
    expect(button("Avis plus anciens")).toBeEnabled();
    await act(async () => button("Avis plus anciens")!.click());
    expect(host).toHaveTextContent("Impossible de lire les avis.");
    expect(button("Réessayer")).toBeEnabled();
    await act(async () => button("Réessayer")!.click());

    expect(host).toHaveTextContent(rows[150].body);
    expect(host).not.toHaveTextContent(rows[149].body);
    expect(button("Masquer")).toBeEnabled();
    expect(button("Avis plus anciens")).toBeDisabled();
    expect(seen[0].searchParams.get("order")).toBe("created_at.desc,id.desc");
    expect(seen[0].searchParams.get("limit")).toBe("151");
    const expected = `(created_at.lt.${time},and(created_at.eq.${time},id.lt.${rows[149].id}))`;
    expect(seen.slice(1).map(url => url.searchParams.get("or"))).toEqual([expected, expected]);
    await act(async () => button("Avis plus récents")!.click());
    expect(host).toHaveTextContent(rows[149].body);
    expect(host).not.toHaveTextContent(rows[150].body);
  });
});
