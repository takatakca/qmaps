import type { ReactNode } from "react";
import { DAYS, DAY_LABELS_FR, formatDateKey, formatDayHours, isValidBlock, type DayHours, type HoursBlock } from "@/lib/businessHours";

const formatCivilDate = new Intl.DateTimeFormat("fr-CA", { dateStyle: "long", timeZone: "UTC" });
const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

function isHoursBlock(value: unknown): value is HoursBlock {
  return isRecord(value) && typeof value.open === "string" && typeof value.close === "string" &&
    value.open.length === 5 && value.close.length === 5 &&
    isValidBlock({ open: value.open, close: value.close });
}

function publishedDay(value: unknown): DayHours | null {
  // The editor's permissive parser fills in missing days as closed. Never do
  // that on a public listing: an explicit closure and missing data differ.
  if (!isRecord(value) || typeof value.closed !== "boolean" || !Array.isArray(value.blocks)) return null;
  const { closed, blocks } = value;
  if (closed !== (blocks.length === 0) || blocks.length > 2 || !blocks.every(isHoursBlock)) return null;
  return { closed, blocks };
}

type HoursRow = { key: string; label: ReactNode; day: DayHours };

function regularRows(weekly: unknown): HoursRow[] {
  if (!isRecord(weekly)) return [];
  return DAYS.flatMap(key => {
    const day = publishedDay(weekly[key]);
    return day ? [{ key, label: DAY_LABELS_FR[key], day }] : [];
  });
}

function exceptionRows(special: unknown): HoursRow[] {
  if (!isRecord(special)) return [];
  const todayInQuebec = formatDateKey(new Date());
  return Object.keys(special).sort().flatMap(key => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || key < todayInQuebec) return [];
    const date = new Date(`${key}T00:00:00Z`);
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== key) return [];
    const day = publishedDay(special[key]);
    return day ? [{ key, label: <time dateTime={key}>{formatCivilDate.format(date)}</time>, day }] : [];
  });
}

function HoursSection({ label, description, rows }: { label: string; description?: string; rows: HoursRow[] }) {
  if (!rows.length) return null;
  return <section className="space-y-2" aria-label={label}>
    <h2 className="text-lg font-semibold">{label}</h2>
    {description && <p className="text-sm text-muted-foreground">{description}</p>}
    <dl className="space-y-2 text-sm">
      {rows.map(({ key, label, day }) => <div key={key} className="flex flex-wrap justify-between gap-x-4">
        <dt className="font-medium">{label}</dt>
        <dd>{formatDayHours(day)}</dd>
      </div>)}
    </dl>
  </section>;
}

export default function PublicListingHours({ weekly, special }: { weekly: unknown; special: unknown }) {
  return <>
    <HoursSection label="Horaires habituels" rows={regularRows(weekly)} />
    <HoursSection label="Heures spéciales" description="Ces horaires remplacent les horaires habituels aux dates indiquées."
      rows={exceptionRows(special)} />
  </>;
}
