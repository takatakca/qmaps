import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Services from "@/pages/Services";

const useAllCategories = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/useAllCategories", () => ({ useAllCategories }));
vi.mock("@/components/Seo", () => ({ default: () => null }));
vi.mock("@/components/BottomNav", () => ({ default: () => null }));

const categories = ["cleaning", "contractors", "electricians", "plumbers"].map(slug => ({
  id: slug, slug, name: slug, parent_id: null, icon: null, category_type: null,
}));
let host: HTMLDivElement;
let root: Root;

function SearchDestination() {
  const { search } = useLocation();
  return <output>{new URLSearchParams(search).get("q")}</output>;
}

function shortcuts() {
  return [...host.querySelectorAll<HTMLAnchorElement>("section a")];
}

async function render() {
  await act(async () => root.render(
    <MemoryRouter initialEntries={["/services"]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Routes>
        <Route path="/services" element={<Services />} />
        <Route path="/search" element={<SearchDestination />} />
      </Routes>
    </MemoryRouter>,
  ));
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  useAllCategories.mockReset();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("public service shortcuts", () => {
  it("links only matched live slugs to category hubs and opens all others as a real search", async () => {
    useAllCategories.mockReturnValue({ categories, loading: false, error: false });
    await render();
    expect(useAllCategories).toHaveBeenCalledWith("directory");
    const all = shortcuts();
    expect(all).toHaveLength(29);
    expect(all.map(a => a.getAttribute("href")).filter(href => href?.startsWith("/c/")))
      .toEqual(["/c/cleaning", "/c/contractors", "/c/electricians"]);
    const search = all.filter(a => a.pathname === "/search");
    expect(search).toHaveLength(26);
    expect(search.map(a => new URLSearchParams(a.search).get("q"))).toEqual(search.map(a => a.textContent));
    const taxes = search.find(a => a.textContent === "Préparation d'impôts")!;
    await act(async () => taxes.click());
    expect(host.querySelector("output")).toHaveTextContent("Préparation d'impôts");
  });

  it.each([
    { loading: true, error: false },
    { loading: false, error: true },
  ])("keeps search shortcuts available when category verification is $loading/$error", async state => {
    useAllCategories.mockReturnValue({ categories, ...state });
    await render();
    expect(shortcuts()).toHaveLength(29);
    expect(shortcuts().every(a => a.pathname === "/search")).toBe(true);
  });
});
