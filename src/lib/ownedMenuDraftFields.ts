import { parseMenuPriceCents } from "@/lib/menuItems";

export type MenuDraftEntry = { name: string; description: string; category: string; price: string };
export type MenuDraftFields = { name: string; description: string | null; category: string | null; priceCents: number | null; currency: "CAD" };

export function normalizeOwnedMenuFields(entry: MenuDraftEntry): { fields: MenuDraftFields } | { invalid: "price" | "text" } {
  const name = entry.name.trim(), description = entry.description.trim(), category = entry.category.trim();
  const priceCents = parseMenuPriceCents(entry.price);
  if (priceCents === undefined) return { invalid: "price" };
  const clean = (value: string, max: number) => Array.from(value).length <= max && !/\p{Cc}/u.test(value);
  if (!name || !clean(name, 160) || !clean(category, 120) || Array.from(description).length > 1500 ||
    /\p{Cc}/u.test(description.replace(/[\t\r\n]/g, ""))) return { invalid: "text" };
  return { fields: { name, description: description || null, category: category || null, priceCents, currency: "CAD" } };
}

export function equalOwnedMenuFields(a: MenuDraftFields, b: MenuDraftFields) {
  return a.name === b.name && a.description === b.description && a.category === b.category &&
    a.priceCents === b.priceCents && a.currency === b.currency;
}
