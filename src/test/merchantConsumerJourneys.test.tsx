import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import MerchantContentEditor from "@/components/merchant/MerchantContentEditor";
import BusinessContentFeed from "@/components/business/BusinessContentFeed";
import { merchantContentKey, type BusinessContent } from "@/lib/businessContent";

const db = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "owner" } }),
}));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return {
    supabase: createClient("https://test.invalid", "test-key", {
      auth: { persistSession: false },
      global: { fetch: db.fetch },
    }),
  };
});

let root: Root;
let host: HTMLDivElement;
let cache: QueryClient;
let stored: BusinessContent[];
let refuse: boolean;
let failList: boolean;
let failListAfterWrite: boolean;
let patchOutcome: "lost" | "refused" | "not-applied" | "removed" | null;
let postOutcome: "lost" | "not-applied" | null;
let failExactRead: boolean;
let activeBusiness: boolean;
let replaceReceipt: ((row: BusinessContent) => unknown) | undefined;
const button = (label: string) =>
  Array.from(host.querySelectorAll("button")).find(
    (b) => b.textContent === label,
  );

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  notifyManager.setNotifyFunction(callback => { act(callback); });
  cache = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  stored = [];
  refuse = false;
  failList = false;
  failListAfterWrite = false;
  patchOutcome = postOutcome = null;
  failExactRead = false;
  activeBusiness = true;
  replaceReceipt = undefined;
  db.fetch
    .mockReset()
    .mockImplementation(async (raw: string, init: RequestInit) => {
      const url = new URL(raw);
      const json = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), {
          status,
          headers: { "content-type": "application/json" },
        });
      if (url.pathname.endsWith("/businesses"))
        return json([{ id: "shop", name: "Commerce démo", is_active: activeBusiness }]);
      if (!url.pathname.endsWith("/business_content"))
        throw new Error("Unexpected endpoint");
      if (init.method === "POST") {
        if (refuse) return json({ code: "42501", message: "Denied" }, 403);
        const row = JSON.parse(String(init.body));
        const confirmed = { ...row, created_at: "2026-11-21T00:00:00Z" };
        if (!replaceReceipt && postOutcome !== "not-applied") stored.push(confirmed);
        if (postOutcome) return json({ message: "Service temporairement indisponible" }, 503);
        if (failListAfterWrite) failList = true;
        return json(replaceReceipt ? replaceReceipt(confirmed) : confirmed, 201);
      }
      if (init.method === "PATCH") {
        const index = stored.findIndex(row => "eq." + row.id === url.searchParams.get("id")
          && "eq." + row.business_id === url.searchParams.get("business_id")
          && "eq." + row.kind === url.searchParams.get("kind")
          && (["title", "body", "link_url", "is_published"] as const).every(field =>
            !url.searchParams.has(field) || url.searchParams.get(field) ===
              (row[field] === null ? "is.null" : `eq.${row[field]}`)));
        if (index < 0) return json({ code: "PGRST116", details: "The result contains 0 rows", message: "No matching content" }, 406);
        if (patchOutcome === "refused") return json({ code: "42501", message: "Denied" }, 403);
        if (patchOutcome === "removed") stored.splice(index, 1);
        else if (patchOutcome !== "not-applied") stored[index] = { ...stored[index], ...JSON.parse(String(init.body)) };
        if (patchOutcome) return json({ message: "Service temporairement indisponible" }, 503);
        return json(stored[index]);
      }
      if (failExactRead && url.searchParams.has("id")) return json({ message: "Service temporairement indisponible" }, 503);
      if (failList) return json({ message: "Service temporairement indisponible" }, 503);
      const rows = stored.filter(
        (r) =>
          "eq." + r.kind === url.searchParams.get("kind") &&
          (!url.searchParams.has("id") || "eq." + r.id === url.searchParams.get("id")) &&
          (!url.searchParams.has("business_id") || "eq." + r.business_id === url.searchParams.get("business_id")) &&
          (!url.searchParams.has("is_published") || (r.is_published && activeBusiness)),
      );
      return json(rows);
    });
});
afterEach(async () => {
  await act(async () => root.unmount());
  cache.clear();
  notifyManager.setNotifyFunction(callback => { callback(); });
  host.remove();
  vi.unstubAllGlobals();
});
async function render(element: React.ReactNode) {
  await act(async () =>
    root.render(
      <MemoryRouter future={{ v7_startTransition: false, v7_relativeSplatPath: false }}>
        <QueryClientProvider client={cache}>{element}</QueryClientProvider>
      </MemoryRouter>,
    ),
  );
}
async function click(el: HTMLElement) {
  await act(async () => el.click());
}
async function input(el: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function showForm(kind: "action" | "post" = "action") {
  await render(<MerchantContentEditor kind={kind} />);
  const create = kind === "action" ? "Créer le bouton" : "Créer une publication";
  await vi.waitFor(() => expect(button(create)).toBeDefined());
  await click(button(create)!);
  await input(
    host.querySelector('input:not([type="url"]):not([type="checkbox"])')!,
    "Voir le menu",
  );
  await input(
    host.querySelector('input[type="url"]')!,
    "https://example.ca/menu",
  );
  await click(host.querySelector('input[type="checkbox"]')!);
}
it("publishes a merchant action and renders its saved destination on the consumer listing", async () => {
  await showForm();
  await click(button("Enregistrer")!);
  await vi.waitFor(() =>
    expect(host.textContent).toContain("Publication enregistrée."),
  );
  expect(stored).toHaveLength(1);
  expect(stored[0]).toMatchObject({
    business_id: "shop",
    is_published: true,
    title: "Voir le menu",
  });
  await render(<BusinessContentFeed businessId="shop" />);
  await vi.waitFor(() =>
    expect(host.querySelector("a")?.href).toBe("https://example.ca/menu"),
  );
});
it("keeps the merchant draft and reports a refused save", async () => {
  await showForm();
  refuse = true;
  await click(button("Enregistrer")!);
  await vi.waitFor(() =>
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "Enregistrement impossible",
    ),
  );
  expect(host.querySelector<HTMLInputElement>('input[type="url"]')?.value).toBe(
    "https://example.ca/menu",
  );
  expect(stored).toHaveLength(0);
});

it("keeps the action draft visible through a failed list refetch and retries without writing", async () => {
  await showForm();
  failList = true;
  await act(async () => cache.refetchQueries({ queryKey: merchantContentKey("owner", "shop", "action") }));
  await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Le contenu est indisponible."));
  expect(host.querySelector('input[type="url"]')).toHaveValue("https://example.ca/menu");
  expect(button("Enregistrer")).toBeDisabled();
  failList = false;
  await click(button("Réessayer")!);
  await vi.waitFor(() => expect(button("Enregistrer")).toBeEnabled());
  expect(host.querySelector('input[type="url"]')).toHaveValue("https://example.ca/menu");
  expect(host.querySelector('input[type="checkbox"]')).toBeChecked();
  expect(db.fetch.mock.calls.filter(([, options]) => options.method !== "GET")).toHaveLength(0);
});

it("keeps the exact saved confirmation visible if refreshing the list fails", async () => {
  await showForm();
  failListAfterWrite = true;
  await click(button("Enregistrer")!);
  await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Le contenu est indisponible."));
  expect(host.querySelector('[role="status"]')).toHaveTextContent("Publication enregistrée.");
  expect(host.querySelector("form")).toBeNull();
  failList = false;
  await click(button("Réessayer")!);
  await vi.waitFor(() => expect(host).toHaveTextContent("Voir le menu"));
  expect(db.fetch.mock.calls.filter(([, options]) => options.method === "POST")).toHaveLength(1);
});

it.each(["missing fields", "different destination", "unpublished"])("keeps the action draft on a conflicting receipt (%s)", async kind => {
  replaceReceipt = row =>
    kind === "missing fields" ? { id: row.id }
      : kind === "different destination" ? { ...row, link_url: "https://example.ca/autre" }
        : { ...row, is_published: false };
  await showForm();
  await click(button("Enregistrer")!);
  await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Enregistrement non confirmé."));
  expect(host.querySelector('input[type="url"]')).toHaveValue("https://example.ca/menu");
  expect(host.querySelector('[role="status"]')).toBeNull();
  expect(stored).toHaveLength(0);
});

it("updates the exact existing shop button and confirms its new public destination", async () => {
  stored.push({
    id: "bouton-de-recette", business_id: "shop", kind: "action", title: "Voir le menu",
    body: "", link_url: "https://example.ca/menu", is_published: true, created_at: "2026-11-21T00:00:00Z",
  });
  await render(<MerchantContentEditor kind="action" />);
  await vi.waitFor(() => expect(button("Modifier")).toBeEnabled());
  await click(button("Modifier")!);
  await input(host.querySelector('input[type="url"]')!, "https://example.ca/nouveau-menu");
  await click(button("Enregistrer")!);
  await vi.waitFor(() => expect(host.querySelector('[role="status"]')).toHaveTextContent("Publication enregistrée."));
  expect(stored).toHaveLength(1);
  expect(stored[0].link_url).toBe("https://example.ca/nouveau-menu");
  const writes = db.fetch.mock.calls.filter(([, options]) => options.method !== "GET");
  expect(writes).toHaveLength(1);
  const [path, options] = writes[0];
  const params = new URL(String(path)).searchParams;
  expect(options.method).toBe("PATCH");
  expect(params.get("business_id")).toBe("eq.shop");
  expect(params.get("id")).toBe("eq.bouton-de-recette");
  expect(params.get("kind")).toBe("eq.action");
  expect(params.get("select")).toBe("id,business_id,kind,title,body,link_url,is_published");
});

it("garde une publication retirée dans un autre onglet et conserve le brouillon", async () => {
  stored.push({
    id: "actualite-de-recette", business_id: "shop", kind: "post", title: "Première actualité",
    body: "Texte original", link_url: null, is_published: true, created_at: "2026-11-21T00:00:00Z",
  });
  await render(<MerchantContentEditor kind="post" />);
  await vi.waitFor(() => expect(button("Modifier")).toBeEnabled());
  await click(button("Modifier")!);
  const title = host.querySelector<HTMLInputElement>('input:not([type="url"]):not([type="checkbox"])')!;
  await input(title, "Titre corrigé");
  stored[0] = { ...stored[0], is_published: false };
  await click(button("Enregistrer")!);

  expect(stored[0]).toMatchObject({ title: "Première actualité", is_published: false });
  await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Le contenu a changé depuis sa lecture."));
  expect(title).toHaveValue("Titre corrigé");
  expect(button("Enregistrer")).toBeDisabled();
  expect(host.querySelector('[role="status"]')).toBeNull();
  const [request] = writes();
  const params = new URL(request[0]).searchParams;
  expect(params.get("is_published")).toBe("eq.true");
  expect(params.get("link_url")).toBe("is.null");
  await click(button("Annuler")!);
  await vi.waitFor(() => expect(host).toHaveTextContent("Brouillon"));
  expect(writes()).toHaveLength(1);
});

const updatedDestination = "https://example.ca/nouveau-menu";
async function editExistingAction() {
  stored.push({
    id: "bouton-de-recette", business_id: "shop", kind: "action", title: "Voir le menu",
    body: "", link_url: "https://example.ca/menu", is_published: true, created_at: "2026-11-21T00:00:00Z",
  });
  await render(<MerchantContentEditor kind="action" />);
  await vi.waitFor(() => expect(button("Modifier")).toBeEnabled());
  await click(button("Modifier")!);
  await input(host.querySelector('input[type="url"]')!, updatedDestination);
}
const writes = () => db.fetch.mock.calls.filter(([, options]) => options.method !== "GET");
const exactReads = () => db.fetch.mock.calls.filter(([raw, options]) => options.method === "GET" &&
  new URL(raw).searchParams.has("id")).map(([raw]) => new URL(raw).searchParams);

it("confirme un bouton déjà enregistré après perte du reçu PATCH sans rejouer l’écriture", async () => {
  await editExistingAction();
  patchOutcome = "lost";
  await click(button("Enregistrer")!);
  expect(stored[0].link_url).toBe(updatedDestination);
  await vi.waitFor(() => expect(host.querySelector('[role="status"]')).toHaveTextContent("Publication enregistrée."));
  expect(writes()).toHaveLength(1);
  expect(exactReads()).toHaveLength(1);
  expect(Object.fromEntries(exactReads()[0])).toEqual({
    id: "eq.bouton-de-recette", business_id: "eq.shop", kind: "eq.action",
    select: "id,business_id,kind,title,body,link_url,is_published",
  });
});

it("garde le bouton et sa saisie verrouillés si la relecture du reçu échoue, puis relit sans réécrire", async () => {
  await editExistingAction();
  patchOutcome = "lost";
  failExactRead = true;
  await click(button("Enregistrer")!);
  expect(host.querySelector('input[type="url"]')).toHaveValue(updatedDestination);
  expect(button("Enregistrer")).toBeDisabled();
  expect(host.querySelector('[role="status"]')).toBeNull();
  expect(writes()).toHaveLength(1);
  failExactRead = false;
  await click(button("Relire le bouton")!);
  await vi.waitFor(() => expect(host.querySelector('[role="status"]')).toHaveTextContent("Publication enregistrée."));
  expect(writes()).toHaveLength(1);
  expect(exactReads()).toHaveLength(2);
});

it.each(["not-applied", "refused"] as const)("ne confirme ni rejoue un bouton non enregistré (%s)", async outcome => {
  await editExistingAction();
  patchOutcome = outcome;
  await click(button("Enregistrer")!);
  expect(host.querySelector('input[type="url"]')).toHaveValue(updatedDestination);
  expect(host.querySelector('[role="status"]')).toBeNull();
  expect(button("Enregistrer")).toBeEnabled();
  expect(writes()).toHaveLength(1);
  expect(exactReads()).toHaveLength(outcome === "refused" ? 0 : 1);
});

it("confirme une publication Connect déjà enregistrée après perte du reçu sans rejouer le POST", async () => {
  await showForm("post");
  postOutcome = "lost";
  await click(button("Enregistrer")!);
  expect(stored).toHaveLength(1);
  await vi.waitFor(() => expect(host.querySelector('[role="status"]')).toHaveTextContent("Publication enregistrée."));
  expect(writes()).toHaveLength(1);
  expect(exactReads()).toHaveLength(1);
  expect(Object.fromEntries(exactReads()[0])).toEqual({
    id: `eq.${stored[0].id}`, business_id: "eq.shop", kind: "eq.post",
    select: "id,business_id,kind,title,body,link_url,is_published",
  });
  await render(<BusinessContentFeed businessId="shop" />);
  await vi.waitFor(() => expect(host.querySelectorAll("article")).toHaveLength(1));
  expect(host.querySelector("article")).toHaveTextContent("Voir le menu");
});

it("garde le brouillon Connect en attente si la relecture échoue, puis vérifie sans renvoyer le POST", async () => {
  await showForm("post");
  postOutcome = "lost";
  failExactRead = true;
  await click(button("Enregistrer")!);
  expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de vérifier l’enregistrement de la publication.");
  expect(host.querySelector('input[type="url"]')).toHaveValue("https://example.ca/menu");
  expect(button("Enregistrer")).toBeDisabled();
  expect(button("Annuler")).toBeDisabled();
  expect(writes()).toHaveLength(1);
  failExactRead = false;
  await click(button("Relire la publication")!);
  await vi.waitFor(() => expect(host.querySelector('[role="status"]')).toHaveTextContent("Publication enregistrée."));
  expect(writes()).toHaveLength(1);
  expect(exactReads()).toHaveLength(2);
  expect(stored).toHaveLength(1);
});

it("permet de quitter la modification d’une publication devenue introuvable sans la réécrire", async () => {
  stored.push({
    id: "post-de-recette", business_id: "shop", kind: "post", title: "Menu précédent",
    body: "", link_url: "https://example.ca/menu", is_published: true, created_at: "2026-11-21T00:00:00Z",
  });
  await render(<MerchantContentEditor kind="post" />);
  await vi.waitFor(() => expect(button("Modifier")).toBeEnabled());
  await click(button("Modifier")!);
  await input(host.querySelector('input[type="url"]')!, updatedDestination);
  patchOutcome = "removed";
  await click(button("Enregistrer")!);
  expect(button("Annuler")).toBeEnabled();
  expect(button("Enregistrer")).toBeDisabled();
  expect(host.querySelector('input[type="url"]')).toHaveValue(updatedDestination);
  expect(host.querySelector('[role="alert"]')).toHaveTextContent("Cette publication n’est plus accessible.");
  await click(button("Annuler")!);
  await vi.waitFor(() => {
    expect(button("Créer une publication")).toBeEnabled();
    expect(host.querySelector("article")).toBeNull();
  });
  expect(writes()).toHaveLength(1);
  expect(exactReads()).toHaveLength(1);
});

it("ne rejoue pas un ajout Connect absent ou refusé et garde le même brouillon", async () => {
  await showForm("post");
  postOutcome = "not-applied";
  await click(button("Enregistrer")!);
  expect(host.querySelector('[role="alert"]')).toHaveTextContent("Enregistrement non confirmé.");
  expect(button("Enregistrer")).toBeEnabled();
  expect(host.querySelector('input[type="url"]')).toHaveValue("https://example.ca/menu");
  expect(exactReads()).toHaveLength(1);
  expect(stored).toHaveLength(0);
  const firstId = JSON.parse(String(writes()[0][1].body)).id;
  refuse = true;
  await click(button("Enregistrer")!);
  expect(host.querySelector('[role="alert"]')).toHaveTextContent("Enregistrement impossible.");
  expect(exactReads()).toHaveLength(1);
  expect(writes()).toHaveLength(2);
  expect(JSON.parse(String(writes()[1][1].body)).id).toBe(firstId);
  expect(stored).toHaveLength(0);
});

it.each(["action", "post"] as const)("keeps prepared %s content visibly private until the listing is active", async kind => {
  activeBusiness = false;
  await showForm(kind);
  const option = host.querySelector('input[type="checkbox"]')?.closest("label")?.textContent;
  await click(button("Enregistrer")!);
  await vi.waitFor(() => expect(host.querySelector('[role="status"]')).not.toBeNull());
  expect(stored[0]).toMatchObject({ kind, business_id: "shop", is_published: true });
  expect(host.querySelector('[role="status"]')).not.toHaveTextContent("Publication enregistrée.");
  expect(host.querySelector('[role="status"]')).toHaveTextContent("Contenu préparé pour la publication.");
  expect(option).toContain("Rendre visible une fois la fiche active");
  await vi.waitFor(() => expect(host.querySelector("article")).toHaveTextContent("Non visible · fiche inactive"));
  expect(host.querySelector('a[href="/business/shop"]')).toBeNull();
  expect(db.fetch.mock.calls.filter(([, options]) => options.method === "POST")).toHaveLength(1);

  activeBusiness = true;
  await act(async () => cache.refetchQueries({ queryKey: ["content-businesses", "owner"] }));
  await vi.waitFor(() => expect(host.querySelector("article")).toHaveTextContent("Publié"));
  expect(host.querySelector('a[href="/business/shop"]')).not.toBeNull();
  expect(db.fetch.mock.calls.filter(([, options]) => options.method !== "GET")).toHaveLength(1);
});
