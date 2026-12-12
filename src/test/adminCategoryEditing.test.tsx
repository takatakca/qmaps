import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminCategories from "@/pages/admin/AdminCategories";

const api = vi.hoisted(() => ({
  fetch: vi.fn(), update: vi.fn(), insert: vi.fn(), readCreation: vi.fn(), audit: vi.fn(), toast: vi.fn(), adminId: "qa-admin",
}));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://test.invalid", "cle-factice", {
    auth: { persistSession: false }, global: { fetch: api.fetch },
  }) };
});
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: api.adminId } }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: api.toast }) }));
vi.mock("@/components/admin/AdminLayout", () => ({ default: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));

const service = { id: "category-service", name: "Plomberie", slug: "plomberie", icon: null, parent_id: null, is_active: true, sort_order: 20, category_type: "service" };
type Category = Omit<typeof service, "icon" | "parent_id"> & { icon: string | null; parent_id: string | null };
let stored: Category;
let created: Category | undefined;
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.resetAllMocks();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  stored = { ...service };
  created = undefined;
  api.adminId = "qa-admin";
  api.update.mockImplementation(async (patch: Partial<Category>, url: URL) => {
    expect(url.searchParams.get("id")).toBe("eq." + service.id);
    stored = { ...stored, ...patch };
    return url.searchParams.has("select") ? Response.json(stored) : new Response(null, { status: 204 });
  });
  api.insert.mockImplementation(async (payload: Category) => {
    created = payload;
    return Response.json([payload], { status: 201 });
  });
  api.readCreation.mockImplementation(async (filter: string) => Response.json(created && filter === `eq.${created.id}` ? [created] : []));
  api.audit.mockImplementation(async () => new Response(null, { status: 201 }));
  api.fetch.mockImplementation(async (input: string, request: RequestInit) => {
    const url = new URL(input);
    expect(url.origin).toBe("https://test.invalid");
    if (url.pathname === "/rest/v1/admin_audit_logs" && request.method === "POST") {
      return api.audit(JSON.parse(String(request.body)));
    }
    if (url.pathname === "/rest/v1/categories") {
      if (request.method === "GET") {
        const filter = url.searchParams.get("id");
        return filter ? api.readCreation(filter, url) : Response.json(created ? [stored, created] : [stored]);
      }
      if (request.method === "PATCH") return api.update(JSON.parse(String(request.body)), url);
      if (request.method === "POST") return api.insert(JSON.parse(String(request.body)));
    }
    throw new Error("Unexpected request in the local category fixture");
  });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function click(label: string, scope: ParentNode = document.body) {
  const button = findButton(label, scope);
  expect(button, label).toBeEnabled();
  await act(async () => button!.click());
}

function findButton(label: string, scope: ParentNode = document.body) {
  return [...scope.querySelectorAll("button")].find(item => item.textContent === label);
}

async function enterField(value: string, index = 0) {
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
  const field = dialog?.querySelectorAll("input")[index];
  expect(field).toBeInstanceOf(HTMLInputElement);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field!.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return dialog!;
}

const enterName = (name: string) => enterField(name);

describe("classic admin category catalogue", () => {
  it("keeps a category searchable when a concurrent edit moves another category between pages", async () => {
    const catalogue = Array.from({ length: 1002 }, (_, index) => ({
      ...service,
      id: `72a20001-4be0-46ae-92a3-${String(1002 - index).padStart(12, "0")}`,
      name: `Catégorie ${index + 1}`,
      slug: `categorie-${index + 1}`,
      sort_order: index + 1,
    }));
    const requested: URL[] = [];
    api.fetch.mockImplementation(async (input: string, request: RequestInit) => {
      const url = new URL(input);
      expect(request.method).toBe("GET");
      expect(url.pathname).toBe("/rest/v1/categories");
      requested.push(url);
      const order = url.searchParams.get("order");
      const after = url.searchParams.get("id")?.slice(3);
      const offset = Number(url.searchParams.get("offset") ?? 0);
      const limit = Number(url.searchParams.get("limit"));
      const rows = [...catalogue].filter(row => !after || row.id > after)
        .sort((a, b) => order === "id.asc" ? a.id.localeCompare(b.id) : a.sort_order - b.sort_order)
        .slice(offset, offset + limit);
      // Another administrator changes only the display position after the first page is read.
      if (requested.length === 1) catalogue[0] = { ...catalogue[0], sort_order: catalogue.length + 1 };
      return Response.json(rows);
    });

    await act(async () => root.render(<AdminCategories />));
    expect(host).toHaveTextContent("1002 / 1002 catégories");
    const names = [...host.querySelectorAll("span.font-medium")];
    const visibleNames = names.map(node => node.textContent);
    expect(visibleNames.indexOf("Catégorie 2")).toBeLessThan(visibleNames.indexOf("Catégorie 3"));
    const search = host.querySelector<HTMLInputElement>('input[placeholder^="Rechercher"]');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "categorie-1001");
      search!.dispatchEvent(new Event("input", { bubbles: true }));
    });

    expect(host.querySelector("span.self-center.ml-auto")).toHaveTextContent("1 / 1002 catégories");
    expect(host.querySelector("span.font-medium")).toHaveTextContent("Catégorie 1001");
    expect(findButton("Modifier", host)).toBeEnabled();
    expect(requested.map(url => [url.searchParams.get("order"), url.searchParams.get("id")])).toEqual([
      ["id.asc", null], ["id.asc", `gt.${catalogue[2].id}`],
    ]);
  });
});

describe("classic admin category type", () => {
  it("renames a service without changing the non-editable type or claiming it changed in audit", async () => {
    await act(async () => root.render(<AdminCategories />));
    expect(host).toHaveTextContent("Ordre 20 · service");
    await click("Modifier", host);
    const dialog = await enterName("Plomberie résidentielle");
    await click("Enregistrer", dialog);

    expect(stored).toMatchObject({ name: "Plomberie résidentielle", category_type: "service" });
    expect(api.update).toHaveBeenCalledTimes(1);
    expect(api.update.mock.calls[0][0]).not.toHaveProperty("category_type");
    expect(api.audit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ action: "category_updated", target_id: service.id }));
    expect(api.audit.mock.calls[0][0].metadata.changes).not.toHaveProperty("category_type");
    expect(host).toHaveTextContent("Ordre 20 · service");
  });

  it("still creates new categories with the existing business default", async () => {
    await act(async () => root.render(<AdminCategories />));
    await click("Nouvelle catégorie", host);
    const dialog = await enterName("Salon de thé");
    await click("Créer", dialog);
    expect(api.insert).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ name: "Salon de thé", category_type: "business" }));
    expect(created?.id).toMatch(/^[a-f0-9-]{36}$/);
    expect(api.audit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ action: "category_created", target_id: created?.id }));
    expect(api.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Catégorie créée" }));
    expect(host).toHaveTextContent("Salon de thé");
    expect(api.readCreation).not.toHaveBeenCalled();
    expect(api.update).not.toHaveBeenCalled();
  });

  it.each([
    ["just an unrelated ID", () => Response.json([{ id: "new-category" }], { status: 201 })],
    ["another ID", (payload: Category) => Response.json([{ ...payload, id: service.id }], { status: 201 })],
    ["another type", (payload: Category) => Response.json([{ ...payload, category_type: "service" }], { status: 201 })],
    ["a missing stored field", (payload: Category) => {
      const { parent_id: _parent, ...partial } = payload;
      return Response.json([partial], { status: 201 });
    }],
  ])("keeps the draft and skips audit when the insert returns %s", async (_label, reply) => {
    api.insert.mockImplementationOnce(reply);
    await act(async () => root.render(<AdminCategories />));
    await click("Nouvelle catégorie", host);
    const dialog = await enterName("Salon de thé");
    await click("Créer", dialog);

    expect(api.audit).not.toHaveBeenCalled();
    expect(api.toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Catégorie créée" }));
    expect(document.body).toContainElement(dialog);
    expect(dialog.querySelector("input")).toHaveValue("Salon de thé");
    expect(findButton("Créer", dialog)).toBeUndefined();
    expect(findButton("Vérifier la création", dialog)).toBeEnabled();
  });

  it("offers a read-only confirmation when the category was stored and the insert response was lost", async () => {
    api.insert.mockImplementationOnce(async (payload: Category) => {
      created = payload;
      throw new Error("Synthetic connection lost after commit");
    });
    await act(async () => root.render(<AdminCategories />));
    await click("Nouvelle catégorie", host);
    const dialog = await enterName("Salon de thé");
    await click("Créer", dialog);

    expect(created).toMatchObject({ name: "Salon de thé", slug: "salon-de-the" });
    expect(api.insert).toHaveBeenCalledTimes(1);
    expect(api.audit).not.toHaveBeenCalled();
    expect(dialog.querySelector("input")).toBeDisabled();
    await click("Vérifier la création", dialog);

    expect(api.insert).toHaveBeenCalledTimes(1);
    expect(api.readCreation).toHaveBeenCalledExactlyOnceWith(`eq.${created?.id}`, expect.any(URL));
    expect(api.readCreation.mock.calls[0][1].searchParams.get("select"))
      .toBe("id,name,slug,icon,parent_id,is_active,sort_order,category_type");
    expect(api.audit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ action: "category_created", target_id: created?.id }));
    expect(api.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Catégorie créée" }));
    expect(host).toHaveTextContent("Salon de thé");
  });

  it("requires a confirmed empty read before allowing a deliberate retry with the same ID and fields", async () => {
    api.insert.mockRejectedValueOnce(new Error("Synthetic connection failure"))
      .mockImplementationOnce(async (payload: Category) => {
        // The first insert has reached the database by the time the retry arrives.
        created = payload;
        return Response.json({ code: "23505", message: "Duplicate ID" }, { status: 409 });
      });
    api.readCreation
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(Response.json([{ ...service, name: "Salon de thé", slug: "salon-de-the" }]));
    await act(async () => root.render(<AdminCategories />));
    await click("Nouvelle catégorie", host);
    const dialog = await enterName("Salon de thé");
    await click("Créer", dialog);

    await click("Vérifier la création", dialog);
    expect(findButton("Réessayer la création", dialog)).toBeUndefined();
    await click("Vérifier la création", dialog);
    expect(findButton("Réessayer la création", dialog)).toBeUndefined();
    expect(api.audit).not.toHaveBeenCalled();
    await click("Vérifier la création", dialog);
    expect(findButton("Réessayer la création", dialog)).toBeEnabled();
    expect(api.insert).toHaveBeenCalledTimes(1);

    await click("Réessayer la création", dialog);
    expect(api.insert).toHaveBeenCalledTimes(2);
    expect(api.insert.mock.calls[1][0]).toEqual(api.insert.mock.calls[0][0]);
    expect(api.audit).not.toHaveBeenCalled();
    expect(findButton("Réessayer la création", dialog)).toBeUndefined();
    await click("Vérifier la création", dialog);
    expect(api.insert).toHaveBeenCalledTimes(2);
    expect(api.audit).toHaveBeenCalledTimes(1);
  });

  it("leaves a new draft editable after the database confirms it rejected a duplicate slug", async () => {
    api.insert.mockResolvedValueOnce(Response.json({ code: "23505", message: "Duplicate slug" }, { status: 409 }));
    await act(async () => root.render(<AdminCategories />));
    await click("Nouvelle catégorie", host);
    const dialog = await enterName("Salon de thé");
    await click("Créer", dialog);

    expect(dialog.querySelector("input")).toBeEnabled();
    expect(dialog.querySelector("input")).toHaveValue("Salon de thé");
    expect(findButton("Créer", dialog)).toBeEnabled();
    expect(api.audit).not.toHaveBeenCalled();
  });

  it("restores editing after a rejected retry and a confirmed empty read, retaining the draft ID", async () => {
    api.insert.mockRejectedValueOnce(new Error("Synthetic connection failure"))
      .mockResolvedValueOnce(Response.json({ code: "23505", message: "Duplicate slug" }, { status: 409 }));
    await act(async () => root.render(<AdminCategories />));
    await click("Nouvelle catégorie", host);
    const dialog = await enterName("Salon de thé");
    await click("Créer", dialog);
    await click("Vérifier la création", dialog);
    await click("Réessayer la création", dialog);
    expect(dialog.querySelector("input")).toBeDisabled();
    await click("Vérifier la création", dialog);

    expect(dialog.querySelector("input")).toBeEnabled();
    expect(dialog.querySelector("input")).toHaveValue("Salon de thé");
    expect(api.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Création refusée" }));
    expect(api.audit).not.toHaveBeenCalled();
    await enterField("salon-de-the-2", 1);
    await click("Créer", dialog);
    expect(api.insert.mock.calls[2][0]).toMatchObject({ id: api.insert.mock.calls[0][0].id, slug: "salon-de-the-2" });
    expect(api.audit).toHaveBeenCalledTimes(1);
  });

  it("does not audit or expose a pending category receipt under another administrator", async () => {
    let finish!: (response: Response) => void;
    api.insert.mockReturnValueOnce(new Promise<Response>(resolve => { finish = resolve; }));
    await act(async () => root.render(<AdminCategories />));
    await click("Nouvelle catégorie", host);
    const dialog = await enterName("Salon de thé");
    await click("Créer", dialog);
    const request = api.fetch.mock.calls.find(([address, options]) =>
      new URL(address).pathname.endsWith("/categories") && options.method === "POST");
    expect(request).toBeDefined();
    api.adminId = "qa-admin-other";
    await act(async () => root.render(<AdminCategories />));
    expect(request?.[1].signal.aborted).toBe(true);
    await act(async () => finish(Response.json([api.insert.mock.calls[0][0]], { status: 201 })));
    expect(document.querySelector('[role="dialog"]')).not.toBeInTheDocument();
    expect(api.audit).not.toHaveBeenCalled();
    expect(api.toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Catégorie créée" }));
  });

  it.each([
    ["a 204 response without a row", () => new Response(null, { status: 204 })],
    ["a receipt for another category", () => Response.json({ ...stored, id: "other", name: "Plomberie résidentielle" })],
    ["a receipt with different fields", () => Response.json(stored)],
  ])("keeps the edit open and skips auditing after %s", async (_description, response) => {
    api.update.mockImplementationOnce(response);
    await act(async () => root.render(<AdminCategories />));
    await click("Modifier", host);
    const dialog = await enterName("Plomberie résidentielle");
    await click("Enregistrer", dialog);

    expect(document.body).toContainElement(dialog);
    expect(dialog.querySelector("input")).toHaveValue("Plomberie résidentielle");
    expect(api.update).toHaveBeenCalledTimes(1);
    expect(api.audit).not.toHaveBeenCalled();
    expect(api.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Modification non confirmée" }));
    expect(api.toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Catégorie mise à jour" }));
  });

  it("sends one edit while the response is pending", async () => {
    let completeEdit: (response: Response) => void = () => { throw new Error("Edit did not start"); };
    api.update.mockImplementationOnce(() => new Promise<Response>(resolve => { completeEdit = resolve; }));
    await act(async () => root.render(<AdminCategories />));
    await click("Modifier", host);
    const dialog = await enterName("Plomberie résidentielle");
    const save = [...dialog.querySelectorAll("button")].find(button => button.textContent === "Enregistrer");
    expect(save).toBeEnabled();
    await act(async () => { save!.click(); save!.click(); });
    expect(api.update).toHaveBeenCalledTimes(1);
    expect(save).toBeDisabled();
    expect(api.audit).not.toHaveBeenCalled();
    await act(async () => {
      stored = { ...stored, name: "Plomberie résidentielle" };
      completeEdit(Response.json(stored));
    });
    expect(api.audit).toHaveBeenCalledTimes(1);
  });
});
