import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import EditCategoryModal from "@/components/merchant/info/EditCategoryModal";
import type { Tables } from "@/integrations/supabase/types";

const fake = vi.hoisted(() => ({ from: vi.fn(), toast: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: fake.from } }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: fake.toast }) }));
const business = { id: "qa-business", owner_user_id: "qa-merchant" } as Tables<"businesses">;
const link = (category_id: string) => ({ business_id: business.id, category_id });
const readError = "Impossible de vérifier les catégories enregistrées.";
const partial = "La sélection n’a pas été entièrement enregistrée. Vos choix sont conservés.";
type Result<T> = { data: T | null; error: { status: number; message: string } | null };
const failure = { data: null, error: { status: 503, message: "Service temporairement indisponible" } };
let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  fake.from.mockReset();
  fake.toast.mockReset();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function service(existing: string[] = ["A"]) {
  const persisted = new Set(existing);
  const onSaved = vi.fn();
  const onClose = vi.fn();
  const getCatalogue = vi.fn(async () => ({
    data: ["A", "B", "C", "D", "E", "F"].map(id => ({ id, name: `Catégorie ${id}` })),
    error: null,
  }));
  const getLinks = vi.fn(async (): Promise<Result<{ category_id: string }[]>> => ({ data: [...persisted].map(category_id => ({ category_id })), error: null }));
  const addLinks = vi.fn(async (rows: ReturnType<typeof link>[]): Promise<Result<ReturnType<typeof link>[]>> => {
    rows.forEach(({ category_id }) => persisted.add(category_id));
    return { data: rows, error: null };
  });
  const removeLinks = vi.fn(async (ids: string[]): Promise<Result<ReturnType<typeof link>[]>> => {
    ids.forEach(id => persisted.delete(id));
    return { data: ids.map(link), error: null };
  });
  fake.from.mockImplementation((table: string) => {
    if (table === "categories") return {
      select: () => ({ eq: () => ({ order: getCatalogue }) }),
    };
    expect(table).toBe("business_categories");
    return {
      select: (columns: string) => {
        expect(columns).toBe("category_id");
        return { eq: (key: string, id: string) => {
          expect([key, id]).toEqual(["business_id", business.id]);
          return getLinks();
        } };
      },
      insert: (rows: ReturnType<typeof link>[]) => ({ select: (columns: string) => {
        expect(columns).toBe("business_id,category_id");
        return addLinks(rows);
      } }),
      delete: () => ({ eq: (key: string, id: string) => ({ in: (column: string, ids: string[]) => ({
        select: (columns: string) => {
          expect([key, id, column, columns]).toEqual(["business_id", business.id, "category_id", "business_id,category_id"]);
          return removeLinks(ids);
        },
      }) }) }),
    };
  });
  const open = () => act(async () => root.render(<EditCategoryModal open business={business} onSaved={onSaved} onClose={onClose} />));
  return { open, persisted, onSaved, onClose, getCatalogue, getLinks, addLinks, removeLinks };
}

const button = (name: string) => [...document.body.querySelectorAll<HTMLButtonElement>("button")]
  .find(item => item.textContent?.trim() === name);
async function click(name: string) {
  const control = button(name);
  expect(control).toBeEnabled();
  await act(async () => control!.click());
}
async function replaceAWithB() {
  await click("Catégorie A");
  await click("Catégorie B");
  await click("Sauvegarder");
}

const unavailable = () => Promise.resolve(failure);

describe("replacement of public merchant categories", () => {
  it("leaves A in place after a rejected addition and reopens only the read-back draft", async () => {
    const db = service();
    db.addLinks.mockImplementationOnce(unavailable);
    await db.open();
    await replaceAWithB();
    expect(db.addLinks).toHaveBeenCalledExactlyOnceWith([link("B")]);
    expect(db.removeLinks).not.toHaveBeenCalled();
    expect([...db.persisted]).toEqual(["A"]);
    expect(db.getLinks).toHaveBeenCalledTimes(2);
    expect(button("Catégorie A")).toHaveAttribute("aria-pressed", "false");
    expect(button("Catégorie B")).toHaveAttribute("aria-pressed", "true");
    expect(document.body).toHaveTextContent(partial);
    expect(db.onClose).not.toHaveBeenCalled();
    expect(db.onSaved).not.toHaveBeenCalled();
    expect(fake.toast).not.toHaveBeenCalled();
  });

  it("supports a replacement with five categories even though additions come first", async () => {
    const db = service(["A", "C", "D", "E", "F"]);
    await db.open();
    await replaceAWithB();
    expect(db.addLinks).toHaveBeenCalledExactlyOnceWith([link("B")]);
    expect(db.removeLinks).toHaveBeenCalledExactlyOnceWith(["A"]);
    expect(db.addLinks.mock.invocationCallOrder[0]).toBeLessThan(db.removeLinks.mock.invocationCallOrder[0]);
    expect([...db.persisted]).toEqual(["C", "D", "E", "F", "B"]);
    expect(db.getLinks).toHaveBeenCalledTimes(2);
    expect(db.onSaved).toHaveBeenCalledTimes(1);
    expect(db.onClose).toHaveBeenCalledTimes(1);
  });

  it("never deletes after a mismatched addition receipt even if the new category was written", async () => {
    const db = service();
    db.addLinks.mockImplementationOnce(async rows => {
      rows.forEach(({ category_id }) => db.persisted.add(category_id));
      return { data: [{ ...link("B"), business_id: "other-business" }], error: null };
    });
    await db.open();
    await replaceAWithB();
    expect(db.removeLinks).not.toHaveBeenCalled();
    expect([...db.persisted]).toEqual(["A", "B"]);
    expect(document.body).toHaveTextContent(partial);
    await click("Sauvegarder");
    expect(db.addLinks).toHaveBeenCalledTimes(1);
    expect(db.removeLinks).toHaveBeenCalledExactlyOnceWith(["A"]);
    expect([...db.persisted]).toEqual(["B"]);
    expect(db.onSaved).toHaveBeenCalledTimes(1);
  });

  it("holds the draft on failed post-write read and only retries GET before allowing an explicit save", async () => {
    const db = service();
    db.removeLinks.mockImplementationOnce(unavailable);
    await db.open();
    db.getLinks.mockImplementationOnce(unavailable);
    await replaceAWithB();
    expect(document.body).toHaveTextContent(readError);
    expect(button("Sauvegarder")).toBeDisabled();
    expect(button("Catégorie B")).toHaveAttribute("aria-pressed", "true");
    expect(db.onClose).not.toHaveBeenCalled();
    await click("Relire les catégories");
    expect(db.getLinks).toHaveBeenCalledTimes(3);
    expect(db.getCatalogue).toHaveBeenCalledTimes(1);
    expect(db.addLinks).toHaveBeenCalledTimes(1);
    expect(db.removeLinks).toHaveBeenCalledTimes(1);
    expect(document.body).toHaveTextContent(partial);
    expect(button("Catégorie A")).toHaveAttribute("aria-pressed", "false");
    await click("Sauvegarder");
    expect(db.addLinks).toHaveBeenCalledTimes(1);
    expect(db.removeLinks).toHaveBeenCalledTimes(2);
    expect([...db.persisted]).toEqual(["B"]);
    expect(db.onSaved).toHaveBeenCalledTimes(1);
  });

  it("does not treat a failed first assignment read as an empty selection", async () => {
    const db = service();
    db.getLinks.mockImplementationOnce(unavailable);
    await db.open();
    expect(document.body).toHaveTextContent(readError);
    expect(document.body).not.toHaveTextContent("Aucune catégorie trouvée.");
    expect(button("Sauvegarder")).toBeDisabled();
    await click("Relire les catégories");
    expect(button("Catégorie A")).toHaveAttribute("aria-pressed", "true");
    expect(button("Sauvegarder")).toBeDisabled();
    expect(db.addLinks).not.toHaveBeenCalled();
    expect(db.removeLinks).not.toHaveBeenCalled();
  });
});
