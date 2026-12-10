import { useEffect, useState } from "react";
import type { BrowserReadCredentials } from "@/lib/browserSession";
import { isBusinessStatus, isPubliclyVisibleStatus } from "@/lib/businessStatus";
import { exampleListingTitle } from "@/lib/exampleListing";
import { serviceFilters } from "@/lib/searchFilters";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const amenities = [
  ...serviceFilters,
  { key: "Drive-Thru", label: "Service au volant" },
  { key: "Bike Parking", label: "Stationnement pour vélos" },
  { key: "Changing tables", label: "Tables à langer" },
  { key: "High chairs", label: "Chaises hautes" },
  { key: "Outdoor Seating", label: "Terrasse" },
  { key: "Dogs Allowed", label: "Chiens admis" },
] as const;

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
}

function publicAmenityLabels(value: unknown, id: string): string[] {
  const row = record(value);
  if (typeof row?.id !== "string" || row.id.toLowerCase() !== id ||
      typeof row.name !== "string" || !row.name.trim() || exampleListingTitle({ id, name: row.name }) ||
      !isBusinessStatus(row.status) || !isPubliclyVisibleStatus(row.status)) return [];

  const attributes = record(row.attributes);
  const flags = record(attributes?.boolean);
  const choices = record(attributes?.single);
  const legacy = Array.isArray(row.amenities) ? row.amenities : [];
  // The old flat array mirrors structured values. For an explicit structured
  // value, never let its stale mirror override false or malformed input.
  const labels: string[] = amenities.flatMap(({ key, label }) => (
    flags && Object.prototype.hasOwnProperty.call(flags, key) ? flags[key] === true : legacy.includes(key)
  ) ? [label] : []);
  const legacyWifi = ["Free", "Paid", "No"].filter(option => legacy.includes(`wifi::${option}`));
  const wifi = choices && Object.prototype.hasOwnProperty.call(choices, "wifi")
    ? choices.wifi : legacyWifi.length === 1 ? legacyWifi[0] : null;
  if (wifi === "Free") labels.push("Wi-Fi gratuit");
  if (wifi === "Paid") labels.push("Wi-Fi payant");
  return labels;
}

export default function PublicListingAmenities({ id, credentials }: {
  id: string;
  credentials: BrowserReadCredentials;
}) {
  const [loaded, setLoaded] = useState<{ id: string; credentials: BrowserReadCredentials; labels: string[] } | null>(null);

  useEffect(() => {
    if (!uuid.test(id)) return;
    const request = new AbortController();
    const { signal } = request;
    async function load() {
      try {
        const response = await fetch(`/api/v1/browser/directory/${encodeURIComponent(id)}`, {
          method: "GET", cache: "no-store", credentials, signal,
        });
        const mime = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
        if (response.status !== 200 || mime !== "application/json" || signal.aborted) return;
        const labels = publicAmenityLabels(await response.json(), id);
        if (!signal.aborted) setLoaded({ id, credentials, labels });
      } catch { /* An unavailable optional detail never interrupts the listing. */ }
    }
    void load();
    return () => request.abort();
  }, [id, credentials]);

  const labels = loaded?.id === id && loaded.credentials === credentials ? loaded.labels : [];
  if (labels.length === 0) return null;

  return <section className="space-y-2" aria-label="Commodités">
    <h2 className="text-lg font-semibold">Commodités</h2>
    <ul className="list-disc space-y-1 pl-5">
      {labels.map(label => <li key={label}>{label}</li>)}
    </ul>
  </section>;
}
