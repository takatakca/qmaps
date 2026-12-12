import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Link, MemoryRouter, Route, Routes, useParams } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AddPhoto from "@/pages/AddPhoto";

const fixture = vi.hoisted(() => ({ fetch: vi.fn(), toast: vi.fn(), nearby: vi.fn(), viewer: { id: "compte-medias" } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: fixture.viewer, loading: false }) }));
vi.mock("@/hooks/useNearbyBusinesses", () => ({ useNearbyBusinesses: fixture.nearby }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: fixture.toast }) }));
vi.mock("@/components/BottomNav", () => ({ default: () => null }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://recette.invalid", "public-fixture-key", {
    auth: { persistSession: false }, global: { fetch: fixture.fetch },
  }) };
});

const alpha = { id: "fiche-alpha", name: "Commerce Alpha", address: "10 rue de Recette", image_url: null };
const bravo = { id: "fiche-bravo", name: "Commerce Bravo", address: "11 rue de Recette", image_url: null };
const publicAsset = "https://recette.invalid/storage/v1/object/public/photos/customer-media/compte-medias/fiche-alpha/";
const inputCaption = () => host.querySelector<HTMLTextAreaElement>("textarea");
const heading = () => host.querySelector("h1");
let host: HTMLDivElement;
let root: Root;
let cache: QueryClient;
let paths: string[];
type Photo = { id: string; business_id: string; user_id: string; url: string; media_type: string; caption: string | null };
let receivedRows: Photo[];
let readReceipt: () => Response;
let reads: URL[];
let finish: (response: Response) => void;
let write: Promise<Response>;

function PublicListing() {
  return <h1>Fiche publique {useParams().id}</h1>;
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fixture.viewer = { id: "compte-medias" };
  fixture.toast.mockReset();
  fixture.nearby.mockReturnValue({ businesses: [alpha, bravo], loading: false, error: null, refresh: vi.fn() });
  paths = [];
  receivedRows = [];
  reads = [];
  readReceipt = () => Response.json([]);
  write = new Promise(resolve => { finish = resolve; });
  fixture.fetch.mockReset().mockImplementation(async (input: string, init: RequestInit) => {
    const url = new URL(input);
    expect(url.origin).toBe("https://recette.invalid");
    if (init.method === "GET") {
      expect(url.pathname).toBe("/rest/v1/business_photos");
      reads.push(url);
      return readReceipt();
    }
    expect(init.method).toBe("POST");
    paths.push(url.pathname);
    if (url.pathname.startsWith("/storage/v1/object/photos/"))
      return Response.json({ Key: url.pathname.split("/object/")[1], Id: "media-recette" });
    expect(url.pathname).toBe("/rest/v1/business_photos");
    receivedRows.push(JSON.parse(String(init.body)));
    return write;
  });
  cache = new QueryClient();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  cache.clear();
  host.remove();
  vi.unstubAllGlobals();
});

async function open() {
  await act(async () => root.render(
    <QueryClientProvider client={cache}>
      <MemoryRouter initialEntries={["/recette", "/add-photo"]} initialIndex={1}
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <Routes>
          <Route path="/recette" element={<><h1>Écran précédent</h1><Link to="/add-photo">Revenir à l’ajout</Link></>} />
          <Route path="/add-photo" element={<AddPhoto />} />
          <Route path="/business/:id" element={<PublicListing />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  ));
}

async function click(label: string) {
  const button = [...host.querySelectorAll("button")].find(node => node.textContent?.includes(label));
  expect(button).toBeEnabled();
  await act(async () => button!.click());
}

async function caption(value: string) {
  const field = inputCaption();
  expect(field).toBeEnabled();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, value);
    field!.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function submitAlpha() {
  await click(alpha.name);
  await caption("Légende du commerce Alpha");
  const input = host.querySelector<HTMLInputElement>('input[type="file"]');
  expect(input).toBeEnabled();
  Object.defineProperty(input, "files", { value: [new File(["photo fictive"], "recette.png", { type: "image/png" })] });
  await act(async () => input!.dispatchEvent(new Event("change", { bubbles: true })));
  await vi.waitFor(() => expect(receivedRows).toHaveLength(1));
  expect(paths).toEqual([
    expect.stringMatching(/^\/storage\/v1\/object\/photos\/customer-media\/compte-medias\/fiche-alpha\/[a-f0-9-]+\.png$/),
    "/rest/v1/business_photos",
  ]);
  expect(receivedRows).toEqual([{
    id: expect.stringMatching(/^[a-f0-9-]{36}$/),
    business_id: alpha.id, user_id: fixture.viewer.id, caption: "Légende du commerce Alpha",
    url: expect.stringContaining(publicAsset), media_type: "photo",
  }]);
  expect(receivedRows[0].url).toBe(publicAsset + receivedRows[0].id + ".png");
}

const success = () => Response.json(receivedRows[0], { status: 201 });
const failure = () => Response.json({ message: "Échec de recette" }, { status: 503 });

describe("confirmation de média Classic limitée au brouillon actuel", () => {
  it.each(["change of listing", "back to the same listing", "return from another page"] as const)(
    "does not redirect or clear the new draft after a delayed upload (%s)", async mode => {
    await open();
    await submitAlpha();
    if (mode === "return from another page") {
      const back = heading()!.parentElement!.querySelector("button")!;
      await act(async () => back.click());
      expect(heading()).toHaveTextContent("Écran précédent");
      await act(async () => host.querySelector<HTMLAnchorElement>('a[href="/add-photo"]')!.click());
    } else {
      await click("Changer");
      if (mode === "back to the same listing") {
        await click(bravo.name);
        await click("Changer");
      }
    }
    await click(mode === "change of listing" ? bravo.name : alpha.name);
    await caption("Nouveau brouillon gardé");
    await act(async () => finish(success()));
    expect(heading()).toHaveTextContent("Ajouter photo ou vidéo");
    expect(inputCaption()).toHaveValue("Nouveau brouillon gardé");
    expect(fixture.toast).not.toHaveBeenCalled();
    expect(paths).toHaveLength(2);
  });

  it("does not show the old network failure in a new draft", async () => {
    await open();
    await submitAlpha();
    await click("Changer");
    await click(bravo.name);
    await caption("Brouillon Bravo");
    await act(async () => finish(failure()));
    expect(heading()).toHaveTextContent("Ajouter photo ou vidéo");
    expect(inputCaption()).toHaveValue("Brouillon Bravo");
    expect(fixture.toast).not.toHaveBeenCalled();
    expect(paths).toHaveLength(2);
  });

  it("leaves the next account's selection and draft in place", async () => {
    await open();
    await submitAlpha();
    fixture.viewer = { id: "autre-compte-recette" };
    await open();
    await click(alpha.name);
    await caption("Brouillon de l’autre compte");
    await act(async () => finish(success()));
    expect(heading()).toHaveTextContent("Ajouter photo ou vidéo");
    expect(inputCaption()).toHaveValue("Brouillon de l’autre compte");
    expect(fixture.toast).not.toHaveBeenCalled();
    expect(paths).toHaveLength(2);
  });

  it("still confirms a successful upload and opens the exact selected listing", async () => {
    await open();
    await submitAlpha();
    await act(async () => finish(success()));
    await vi.waitFor(() => expect(heading()).toHaveTextContent("Fiche publique fiche-alpha"));
    expect(fixture.toast).toHaveBeenCalledExactlyOnceWith({ title: "Photo publiée" });
    expect(paths).toHaveLength(2);
  });

  it("keeps the selected listing and caption when a gallery write has no receipt", async () => {
    await open();
    await submitAlpha();
    await act(async () => finish(new Response(null, { status: 204 })));
    expect(heading()).toHaveTextContent("Ajouter photo ou vidéo");
    expect(inputCaption()).toHaveValue("Légende du commerce Alpha");
    expect(fixture.toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Photo publiée" }));
    expect(paths).toHaveLength(2);
    expect(reads).toHaveLength(1);
  });

  it("reads the exact attempt once after a lost receipt and does not replay either write", async () => {
    await open();
    await submitAlpha();
    readReceipt = () => Response.json([receivedRows[0]]);
    await act(async () => finish(failure()));
    await vi.waitFor(() => expect(heading()).toHaveTextContent("Fiche publique fiche-alpha"));
    expect(fixture.toast).toHaveBeenCalledExactlyOnceWith({ title: "Photo publiée" });
    expect(paths).toHaveLength(2);
    expect(reads).toHaveLength(1);
    expect(Object.fromEntries(reads[0].searchParams)).toEqual({
      select: "id,business_id,user_id,url,media_type,caption",
      id: `eq.${receivedRows[0].id}`, business_id: `eq.${alpha.id}`, user_id: `eq.${fixture.viewer.id}`,
    });
  });

  it("does not confirm a mismatching insert receipt or a row for another account", async () => {
    await open();
    await submitAlpha();
    readReceipt = () => Response.json([{ ...receivedRows[0], user_id: "autre-compte" }]);
    await act(async () => finish(Response.json({ ...receivedRows[0], url: "https://recette.invalid/ancienne.png" }, { status: 201 })));
    expect(heading()).toHaveTextContent("Ajouter photo ou vidéo");
    expect(inputCaption()).toHaveValue("Légende du commerce Alpha");
    expect(fixture.toast).toHaveBeenCalledOnce();
    expect(fixture.toast).toHaveBeenCalledWith(expect.objectContaining({
      description: expect.stringContaining("publication du média n’a pas été confirmée"),
    }));
    expect(paths).toHaveLength(2);
  });
});
