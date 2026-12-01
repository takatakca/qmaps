import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminCategories from "@/pages/admin/AdminCategories";

const api = vi.hoisted(() => ({ from: vi.fn(), update: vi.fn(), insert: vi.fn(), audit: vi.fn(), toast: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: api.from } }));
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
  api.update.mockImplementation((patch: Partial<typeof service>) => ({ eq: async (key: string, value: string) => {
    expect([key, value]).toEqual(["id", service.id]);
    stored = { ...stored, ...patch };
    return { error: null };
  } }));
  api.insert.mockImplementation(() => ({ select: () => ({ single: async () => ({ data: { id: "new-category" }, error: null }) }) }));
  api.audit.mockResolvedValue({ error: null });
  api.from.mockImplementation((table: string) => {
    if (table === "admin_audit_logs") return { insert: api.audit };
    if (table !== "categories") throw new Error("Unexpected table " + table);
    return {
      select: () => ({ order: () => ({ range: async () => ({ data: [stored], error: null }) }) }),
      update: api.update,
      insert: api.insert,
    };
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
  const dialog = document.querySelector('[role="dialog"]');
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
});
