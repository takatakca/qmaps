import { describe, expect, it, vi } from "vitest";
import { searchCategories, type CategoryLite } from "@/hooks/useAllCategories";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));

const category = (id: string, name: string, slug: string): CategoryLite => ({
  id, name, slug, icon: null, parent_id: null, category_type: null,
});
const catalogue = [category("p", "Plombiers", "plumbers"), category("e", "Électriciens", "electricians")];

describe("Québec trade searches", () => {
  it.each([
    ["plomberie", "p"], ["plumbing", "p"], [" ÉLECTRICITÉ ", "e"], ["électriciennes", "e"],
  ])("suggests the active category for %s", (term, id) => {
    expect(searchCategories(catalogue, term).map(result => result.id)).toEqual([id]);
  });

  it("keeps business names as text searches and skips categories missing from the catalogue", () => {
    expect(searchCategories(catalogue, "Plomberie Jacco")).toEqual([]);
    expect(searchCategories([catalogue[1]], "plomberie")).toEqual([]);
  });
});
