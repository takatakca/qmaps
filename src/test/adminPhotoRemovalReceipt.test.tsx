import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminPhotos from "@/pages/admin/AdminPhotos";

const fake = vi.hoisted(() => ({ fetch: vi.fn(), toast: vi.fn(), user: { id: "admin-recette" } }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: fake.toast }) }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: fake.user, loading: false }) }));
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
type PhotoTable = "business_photos" | "review_photos";
const initialPhotos = (table: PhotoTable) => table === "business_photos" ? [business] : [review, other];
let host: HTMLDivElement;
let root: Root;
let reply: (row: typeof review) => Response | Promise<Response>;
let read: (table: PhotoTable, init: RequestInit, url: URL) => Response | Promise<Response>;
let expectedDelete: (table: PhotoTable) => typeof review;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("confirm", vi.fn(() => true));
  fake.toast.mockReset();
  fake.user = { id: "admin-recette" };
  reply = row => Response.json({ id: row.id });
  read = table => Response.json(initialPhotos(table));
  expectedDelete = table => initialPhotos(table)[0];
  fake.fetch.mockReset().mockImplementation(async (input: string, options: RequestInit) => {
    const url = new URL(input);
    expect(["/rest/v1/business_photos", "/rest/v1/review_photos"]).toContain(url.pathname);
    const table = url.pathname.split("/").at(-1) as PhotoTable;
    if (options.method === "GET") return read(table, options, url);
    const row = expectedDelete(table);
    expect(options.method).toBe("DELETE");
    expect(url.searchParams.get("id")).toBe(`eq.${row.id}`);
    return reply(row);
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
const retry = () => [...host.querySelectorAll("button")].find(el => el.textContent?.trim() === "Réessayer la lecture");
const reads = () => fake.fetch.mock.calls.map(([url, options]) => [new URL(url).pathname, options.method]);
const get = (table: PhotoTable) => ["/rest/v1/" + table, "GET"];
const bothReads = [get("business_photos"), get("review_photos")];
async function selectTab(label: string) {
  const tab = [...host.querySelectorAll('[role="tab"]')].find(el => el.textContent?.startsWith(label))!;
  await act(async () => tab.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 })));
}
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

describe("Classic admin gallery reads", () => {
  it("keeps the healthy gallery usable and retries only the failed gallery without writing", async () => {
    const upstream = "Détails internes de recette";
    read = table => table === "business_photos" ? Response.json({ message: upstream }, { status: 503 }) : Response.json([review, other]);
    await mount();
    expect(host.querySelector("[role=alert]")).toHaveTextContent("Impossible de charger les photos.");
    expect(activeTab()).toHaveTextContent(/^Entreprises$/);
    expect(host).not.toHaveTextContent("Aucune photo.");
    expect(host).not.toHaveTextContent(upstream);
    expect(retry()).toBeEnabled();
    expect(deletions()).toHaveLength(0);

    await selectTab("Avis");
    expect(activeTab()).toHaveTextContent("Avis (2)");
    expect(thumbnail(review)).toBeInTheDocument();
    expect(retry()).toBeUndefined();
    await selectTab("Entreprises");
    read = table => Response.json(initialPhotos(table));
    await act(async () => retry()!.click());
    expect(activeTab()).toHaveTextContent("Entreprises (1)");
    expect(thumbnail(business)).toBeInTheDocument();
    expect(host.querySelector("[role=alert]")).toBeNull();
    expect(reads().slice(0, 2).sort()).toEqual(bothReads);
    expect(reads().slice(2)).toEqual([get("business_photos")]);
  });

  it.each([
    () => Response.json({ message: "Refus de recette" }, { status: 403 }),
    () => Response.json({ rows: [] }),
  ])("only displays zero for the gallery with a verified empty response", async unusable => {
    read = table => table === "business_photos" ? Response.json([]) : unusable();
    await mount();
    expect(activeTab()).toHaveTextContent("Entreprises (0)");
    expect(host).toHaveTextContent("Aucune photo.");
    expect(host.querySelector("[role=alert]")).toBeNull();
    await selectTab("Avis");
    expect(activeTab()).toHaveTextContent(/^Avis$/);
    expect(retry()).toBeEnabled();
    expect(host).not.toHaveTextContent("Aucune photo.");
    expect(reads().sort()).toEqual(bothReads);
  });

  it("cancels the former account’s gallery read and ignores its delayed response", async () => {
    const currentPhoto = photo("qa-current-admin-photo");
    let oldSignal: AbortSignal | null | undefined;
    let send!: (response: Response) => void;
    const pending = new Promise<Response>(resolve => { send = resolve; });
    read = (table, init) => {
      if (table === "review_photos") return Response.json([]);
      if (fake.user.id === "admin-recette") {
        oldSignal = init.signal;
        return pending;
      }
      return Response.json([currentPhoto]);
    };
    await mount();
    await vi.waitFor(() => expect(reads()).toHaveLength(2));
    expect(host.querySelector("[role=status]")).toHaveTextContent("Chargement");
    await selectTab("Avis");
    expect(activeTab()).toHaveTextContent("Avis (0)");
    fake.user = { id: "autre-admin-recette" };
    await mount();
    expect(oldSignal?.aborted).toBe(true);
    await vi.waitFor(() => expect(thumbnail(currentPhoto)).toBeInTheDocument());
    await act(async () => send(Response.json([business])));
    expect(thumbnail(currentPhoto)).toBeInTheDocument();
    expect(thumbnail(business)).not.toBeInTheDocument();
    expect(reads().slice(0, 2).sort()).toEqual(bothReads);
    expect(reads().slice(2).sort()).toEqual(bothReads);
  });
});


describe("Classic admin gallery pagination", () => {
  const time = "2026-11-28T12:00:00.123456+00:00";
  const photos = Array.from({ length: 61 }, (_value, index) => ({
    ...photo(`00000000-0000-4000-8000-${String(61 - index).padStart(12, "0")}`),
    created_at: time,
  }));
  const more = () => [...host.querySelectorAll("button")].find(el => el.textContent?.trim() === "Afficher les photos suivantes");

  it.each(["business_photos", "review_photos"] as const)("retrouve la 61e photo à date égale dans %s", async table => {
    const requests: URL[] = [];
    read = (current, _init, url) => {
      if (table !== current) return Response.json([]);
      requests.push(url);
      const limit = Number(url.searchParams.get("limit"));
      return Response.json(url.searchParams.has("or") ? photos.slice(60) : photos.slice(0, limit));
    };
    await mount();
    if (table === "review_photos") await selectTab("Avis");
    expect(thumbnail(photos[59])).toBeInTheDocument();
    expect(thumbnail(photos[60])).not.toBeInTheDocument();
    expect(more()).toBeEnabled();
    await act(async () => more()!.click());
    expect(thumbnail(photos[59])).toBeInTheDocument();
    expect(thumbnail(photos[60])).toBeInTheDocument();
    expect(host.querySelectorAll("img")).toHaveLength(61);
    expect(requests.map(url => url.searchParams.get("order"))).toEqual(["created_at.desc,id.desc", "created_at.desc,id.desc"]);
    expect(requests[1].searchParams.get("or")).toBe(`(created_at.lt.${time},and(created_at.eq.${time},id.lt.${photos[59].id}))`);
    expect(more()).toBeUndefined();
    expect(deletions()).toHaveLength(0);
  });

  it("conserve les photos visibles et relit le même curseur en cas d’échec transitoire", async () => {
    const cursors: string[] = [];
    read = (table, _init, url) => {
      if (table !== "business_photos") return Response.json([review]);
      const after = url.searchParams.get("or");
      if (!after) return Response.json(photos.slice(0, Number(url.searchParams.get("limit"))));
      cursors.push(after);
      return cursors.length === 1 ? Response.json({ message: "Indisponible" }, { status: 503 }) : Response.json(photos.slice(60));
    };
    await mount();
    expect(more()).toBeEnabled();
    await act(async () => more()!.click());
    expect(thumbnail(photos[59])).toBeInTheDocument();
    expect(thumbnail(photos[60])).not.toBeInTheDocument();
    expect(host.querySelector("[role=alert]")).toHaveTextContent("Impossible de charger les photos suivantes.");
    await selectTab("Avis");
    expect(thumbnail(review)).toBeInTheDocument();
    expect(host.querySelector("[role=alert]")).toBeNull();
    await selectTab("Entreprises");
    expect(more()).toBeEnabled();
    await act(async () => more()!.click());
    expect(thumbnail(photos[60])).toBeInTheDocument();
    expect(cursors).toHaveLength(2);
    expect(cursors[0]).toEqual(cursors[1]);
    expect(deletions()).toHaveLength(0);
  });

  it("garde les autres photos et l’onglet courant après un retrait sur la deuxième page", async () => {
    read = (table, _init, url) => table === "business_photos"
      ? Response.json([business])
      : Response.json(url.searchParams.has("or") ? photos.slice(60) : photos.slice(0, Number(url.searchParams.get("limit"))));
    expectedDelete = () => photos[60];
    await mount();
    await selectTab("Avis");
    await act(async () => more()!.click());
    const card = thumbnail(photos[60])?.parentElement;
    const button = card?.querySelector("button");
    expect(button).toBeEnabled();
    await act(async () => button!.click());
    expect(thumbnail(photos[60])).not.toBeInTheDocument();
    expect(thumbnail(photos[59])).toBeInTheDocument();
    expect(activeTab()).toHaveTextContent("Avis (60)");
    expect(host).toHaveTextContent("Entreprises (1)");
    await selectTab("Entreprises");
    expect(thumbnail(business)).toBeInTheDocument();
    expect(deletions()).toHaveLength(1);
    expect(fake.fetch).toHaveBeenCalledTimes(4);
  });
});
