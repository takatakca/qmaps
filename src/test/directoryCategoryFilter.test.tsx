import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import SearchFiltersSheet from "@/components/search/SearchFiltersSheet";
import type { CategoryLite } from "@/hooks/useAllCategories";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
afterEach(cleanup);

const categories: CategoryLite[] = [
  { id: "p", slug: "plumbers", name: "Plombiers", icon: null, parent_id: null, category_type: null },
  { id: "e", slug: "electricians", name: "Électriciens", icon: null, parent_id: null, category_type: null },
];

function openFilters() {
  const onCategoryChange = vi.fn();
  render(<SearchFiltersSheet
    open onOpenChange={vi.fn()} categories={categories} selectedCategory=""
    selectedPrice={[]} minRating={null} services={[]} onToggleService={vi.fn()}
    openNow={false} radiusKm={null} hasPosition={false} onCategoryChange={onCategoryChange}
    onTogglePrice={vi.fn()} onMinRatingChange={vi.fn()} onOpenNowChange={vi.fn()}
    onRadiusChange={vi.fn()} onClearFilters={vi.fn()}
  />);
  return onCategoryChange;
}

describe("directory category filter", () => {
  it.each([
    ["plomberie", "Plombiers", "plumbers"],
    ["plumbing", "Plombiers", "plumbers"],
    [" ÉLECTRICITÉ ", "Électriciens", "electricians"],
  ])("selects the listed trade for %s", (query, name, slug) => {
    const select = openFilters();
    fireEvent.change(screen.getByPlaceholderText("Rechercher une catégorie…"), { target: { value: query } });
    fireEvent.click(screen.getByRole("button", { name }));
    expect(select).toHaveBeenCalledWith(slug);
  });

  it("shows no match for a business name and restores the catalogue when cleared", () => {
    openFilters();
    const search = screen.getByPlaceholderText("Rechercher une catégorie…");
    fireEvent.change(search, { target: { value: "Plomberie Jacco" } });
    expect(screen.getByText("Aucune catégorie.")).toBeVisible();
    fireEvent.change(search, { target: { value: "  " } });
    expect(screen.getByRole("button", { name: "Plombiers" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Électriciens" })).toBeVisible();
  });
});
