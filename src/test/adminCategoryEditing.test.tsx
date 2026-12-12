import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminCategories from "@/pages/admin/AdminCategories";

const api = vi.hoisted(() => ({ fetch: vi.fn(), update: vi.fn(), insert: vi.fn(), audit: vi.fn(), toast: vi.fn() }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://test.invalid", "cle-factice", {
    auth: { persistSession: false }, global: { fetch: api.fetch },
  }) };
});
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "qa-admin" } }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: api.toast }) }));
vi.mock("@/components/admin/AdminLayout", () => ({ default: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));

const service = { id: "category-service", name: "Plomberie", slug: "plomberie", icon: null, parent_id: null, is_active: true, sort_order: 20, category_type: "service" };
let stored: typeof service;
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.resetAllMocks();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  stored = { ...service };
  api.update.mockImplementation(async (patch: Partial<typeof service>, url: URL) => {
    expect(url.searchParams.get("id")).toBe("eq." + service.id);
    stored = { ...stored, ...patch };
    return url.searchParams.has("select") ? Response.json(stored) : new Response(null, { status: 204 });
  });
  api.insert.mockImplementation(async () => Response.json({ id: "new-category" }, { status: 201 }));
  api.audit.mockImplementation(async () => new Response(null, { status: 201 }));
  api.fetch.mockImplementation(async (input: string, request: RequestInit) => {
    const url = new URL(input);
    expect(url.origin).toBe("https://test.invalid");
    if (url.pathname === "/rest/v1/admin_audit_logs" && request.method === "POST") {
      return api.audit(JSON.parse(String(request.body)));
    }
    if (url.pathname === "/rest/v1/categories") {
      if (request.method === "GET") return Response.json([stored]);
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
  const button = [...scope.querySelectorAll("button")].find(item => item.textContent === label);
  expect(button, label).toBeEnabled();
  await act(async () => button!.click());
}

async function enterName(name: string) {
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
  const field = dialog?.querySelector("input");
  expect(field).toBeInstanceOf(HTMLInputElement);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, name);
    field!.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return dialog!;
}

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
    expect(api.update).not.toHaveBeenCalled();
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
