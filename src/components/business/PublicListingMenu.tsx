import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import type { BrowserReadCredentials } from "@/lib/browserSession";
import { formatPriceCents, groupMenuItemsByCategory, type MenuItem } from "@/lib/menuItems";
import { withOwnedRequestDeadline } from "@/lib/ownedApi";

const itemLimit = 60;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const currencyCode = /^[A-Za-z]{3}$/;
const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const cleanText = (value: unknown, limit: number, lineBreaks = false) =>
  typeof value === "string" && value.trim() && Array.from(value).length <= limit &&
  !/\p{Cc}/u.test(lineBreaks ? value.replace(/[\t\r\n]/g, "") : value) ? value : null;

type Result = { items: MenuItem[] } | { unavailable: true };

function publicMenu(value: unknown, place: string): MenuItem[] {
  const response = record(value);
  if (response?.placeId !== place || !Array.isArray(response.items) || response.items.length > itemLimit)
    throw new Error("Menu public non confirmé");
  const ids = new Set<string>();
  return response.items.map((item: unknown, order: number) => {
    const row = record(item);
    const id = row?.id;
    const name = cleanText(row?.name, 160);
    if (typeof id !== "string" || id.length !== 36 || !uuid.test(id) || ids.has(id) || !name)
      throw new Error("Article de menu non confirmé");
    ids.add(id);
    const price = row.price_cents;
    const currency = row.currency;
    const hasPrice = typeof price === "number" && Number.isInteger(price) && price >= 0 && price <= 2_147_483_647 &&
      typeof currency === "string" && currency.length === 3 && currencyCode.test(currency);
    return { id, name, business_id: place, description: cleanText(row.description, 1500, true),
      category: cleanText(row.category, 120), price_cents: hasPrice ? price : null,
      currency: hasPrice ? currency : null, sort_order: order };
  });
}

export default function PublicListingMenu({ place, credentials }: { place: string; credentials: BrowserReadCredentials }) {
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<{ place: string; credentials: BrowserReadCredentials; attempt: number; value: Result } | null>(null);
  const result = loaded?.place === place && loaded.credentials === credentials && loaded.attempt === attempt ? loaded.value : null;

  useEffect(() => {
    if (place.length !== 36 || !uuid.test(place)) return;
    const request = new AbortController();
    const { signal } = request;
    const commit = (value: Result) => {
      if (!signal.aborted) setLoaded({ place, credentials, attempt, value });
    };
    void withOwnedRequestDeadline(signal, async bounded => {
      const response = await fetch(`/api/v1/browser/places/${encodeURIComponent(place)}/menu`, {
        method: "GET", credentials, cache: "no-store", signal: bounded,
      });
      if (response.status === 404) return null;
      const mime = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
      if (response.status !== 200 || mime !== "application/json") throw new Error("Menu public indisponible");
      return publicMenu(await response.json(), place);
    }).then(items => {
      if (items) commit({ items });
    }).catch(() => commit({ unavailable: true }));
    return () => request.abort();
  }, [place, credentials, attempt]);

  if (!result) return null;
  if ("unavailable" in result) return <div className="space-y-2">
    <p role="status" className="text-sm text-muted-foreground">Impossible de charger le menu.</p>
    <Button type="button" variant="outline" onClick={() => setAttempt(value => value + 1)}>Réessayer le menu</Button>
  </div>;
  if (!result.items.length) return null;

  return <section className="space-y-4" aria-label="Menu">
    <h2 className="text-lg font-semibold">Menu</h2>
    {groupMenuItemsByCategory(result.items).map(group => <div key={group.category} className="space-y-2">
      <h3 className="font-semibold break-words">{group.category}</h3>
      <ul className="space-y-2">
        {group.items.map(item => <li key={item.id} className="space-y-1 rounded border p-3">
          <div className="flex flex-wrap justify-between gap-2">
            <strong className="break-words">{item.name}</strong>
            {item.price_cents !== null && <span>{formatPriceCents(item.price_cents, item.currency)}</span>}
          </div>
          {item.description && <p className="whitespace-pre-wrap break-words text-sm text-muted-foreground">{item.description}</p>}
        </li>)}
      </ul>
    </div>)}
    {result.items.length === itemLimit && <p className="text-sm text-muted-foreground">Affichage limité à {itemLimit} articles.</p>}
  </section>;
}
