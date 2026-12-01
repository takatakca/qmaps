import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminPhotos from "@/pages/admin/AdminPhotos";

const fake = vi.hoisted(() => ({ fetch: vi.fn(), toast: vi.fn() }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: fake.toast }) }));
vi.mock("@/components/admin/AdminLayout", () => ({
  default: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://test.invalid", "cle-factice", {
    auth: { persistSession: false }, global: { fetch: fake.fetch },
  }) };
});

const photo = (id: string) => ({
  id, url: `https://photos.invalid/${id}.jpg`, created_at: "2026-11-28T12:00:00Z",
});
const business = photo("qa-business-photo");
const review = photo("qa-review-photo");
const other = photo("qa-other-review-photo");
let host: HTMLDivElement;
let root: Root;
let reply: (row: typeof review) => Response | Promise<Response>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("confirm", vi.fn(() => true));
  fake.toast.mockReset();
  reply = row => Response.json({ id: row.id });
  fake.fetch.mockReset().mockImplementation(async (input: string, options: RequestInit) => {
    const url = new URL(input);
    const rows = url.pathname === "/rest/v1/business_photos" ? [business] : [review, other];
    expect(["/rest/v1/business_photos", "/rest/v1/review_photos"]).toContain(url.pathname);
    if (options.method === "GET") return Response.json(rows);
    expect(options.method).toBe("DELETE");
    expect(url.searchParams.get("id")).toBe(`eq.${rows[0].id}`);
    return reply(rows[0]);
  });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const mount = () => act(async () => root.render(<AdminPhotos />));
const activeTab = () => host.querySelector('[role="tab"][aria-selected="true"]');
const thumbnail = (row: typeof review) => host.querySelector(`img[src="${row.url}"]`);
const deletions = () => fake.fetch.mock.calls.filter(([, options]) => options.method === "DELETE");
async function deleteFirst() {
  const button = [...host.querySelectorAll("button")].find(el => el.textContent?.trim() === "Supprimer");
  expect(button).toBeEnabled();
  await act(async () => button!.click());
}

describe("Classic admin gallery removal receipts", () => {
  it.each([
    ["aucun reçu", () => new Response(null, { status: 204 })],
    ["reçu pour une autre ligne", () => Response.json({ id: "qa-other-id" })],
    ["erreur de lecture du résultat", () => Response.json({ message: "Private upstream details" }, { status: 503 })],
  ] as const)("ne confirme pas une suppression sans reçu exact (%s)", async (_label, response) => {
    reply = response;
    await mount();
    await deleteFirst();
    expect(fake.toast).toHaveBeenCalledExactlyOnceWith({
      title: "Suppression non confirmée", description: "Actualisez la galerie avant de réessayer.", variant: "destructive",
    });
    expect(thumbnail(business)).toBeInTheDocument();
    expect(deletions()).toHaveLength(1);
    expect(fake.fetch).toHaveBeenCalledTimes(3);
  });

  it("n’envoie qu’une suppression à la fois jusque dans la même itération", async () => {
    let acknowledge!: (response: Response) => void;
    reply = () => new Promise(resolve => { acknowledge = resolve; });
    await mount();
    const button = [...host.querySelectorAll("button")].find(el => el.textContent?.trim() === "Supprimer")!;
    await act(async () => { button.click(); button.click(); });
    expect(deletions()).toHaveLength(1);
    expect(button).toBeDisabled();
    await act(async () => acknowledge(Response.json({ id: business.id })));
    expect(thumbnail(business)).not.toBeInTheDocument();
    expect(host).toHaveTextContent("Entreprises (0)");
    expect(host).toHaveTextContent("Avis (2)");
    expect(fake.toast).toHaveBeenCalledExactlyOnceWith({ title: "Photo retirée de la galerie" });
    expect(fake.fetch).toHaveBeenCalledTimes(3);
  });

  it("retire uniquement la photo d’avis confirmée et ne ramène pas l’admin à l’onglet Entreprises", async () => {
    await mount();
    const reviewTab = [...host.querySelectorAll('[role="tab"]')].find(el => el.textContent?.startsWith("Avis"))!;
    await act(async () => reviewTab.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 })));
    expect(activeTab()).toHaveTextContent("Avis (2)");
    expect(thumbnail(review)).toBeInTheDocument();

    await deleteFirst();
    expect(activeTab()).toHaveTextContent("Avis (1)");
    expect(thumbnail(review)).not.toBeInTheDocument();
    expect(thumbnail(other)).toBeInTheDocument();
    expect(host).toHaveTextContent("Entreprises (1)");
    expect(fake.toast).toHaveBeenCalledExactlyOnceWith({ title: "Photo retirée de la galerie" });
    expect(fake.fetch).toHaveBeenCalledTimes(3);
    const [[url]] = deletions();
    expect(new URL(url).pathname).toBe("/rest/v1/review_photos");
    expect(new URL(url).searchParams.get("select")).toBe("id");
  });
});
