import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import SearchFiltersSheet from "@/components/search/SearchFiltersSheet";
import type { CategoryLite } from "@/hooks/useAllCategories";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
let root: ReturnType<typeof createRoot>;
let host: HTMLDivElement;

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const categories: CategoryLite[] = [
  { id: "p", slug: "plumbers", name: "Plombiers", icon: null, parent_id: null, category_type: null },
  { id: "e", slug: "electricians", name: "Électriciens", icon: null, parent_id: null, category_type: null },
];

function openFilters() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const onCategoryChange = vi.fn();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root.render(<SearchFiltersSheet
    open onOpenChange={vi.fn()} categories={categories} selectedCategory=""
    selectedPrice={[]} minRating={null} services={[]} onToggleService={vi.fn()}
    openNow={false} radiusKm={null} hasPosition={false} onCategoryChange={onCategoryChange}
    onTogglePrice={vi.fn()} onMinRatingChange={vi.fn()} onOpenNowChange={vi.fn()}
    onRadiusChange={vi.fn()} onClearFilters={vi.fn()}
  />));
  return onCategoryChange;
}

function enterQuery(value: string) {
  const input = document.querySelector<HTMLInputElement>('[role="dialog"] input[placeholder="Rechercher une catégorie…"]')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function categoryButton(name: string) {
  return Array.from(document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'))
    .find(button => button.textContent?.trim() === name);
}

describe("directory category filter", () => {
  it.each([
    ["plomberie", "Plombiers", "plumbers"],
    ["plumbing", "Plombiers", "plumbers"],
    [" ÉLECTRICITÉ ", "Électriciens", "electricians"],
  ])("selects the listed trade for %s", (query, name, slug) => {
    const select = openFilters();
    enterQuery(query);
    const button = categoryButton(name);
    expect(button).toBeDefined();
    act(() => button!.click());
    expect(select).toHaveBeenCalledWith(slug);
  });

  it("shows no match for a business name and restores the catalogue when cleared", () => {
    openFilters();
    enterQuery("Plomberie Jacco");
    expect(document.querySelector('[role="dialog"]')).toHaveTextContent("Aucune catégorie.");
    enterQuery("  ");
    expect(categoryButton("Plombiers")).toBeVisible();
    expect(categoryButton("Électriciens")).toBeVisible();
  });
});
