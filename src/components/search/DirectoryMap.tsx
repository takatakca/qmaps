import { useId, useMemo, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import geometry from "@/assets/maps/quebec.json";
import { ownedListingSearchState, ownedListingUrl } from "@/lib/ownedRoutes";
import {
  directoryMapLocations, directoryMapProjection, fitDirectoryMap, mapHeight, mapWidth, type MapPlace,
} from "@/lib/directoryMap";

function shape(paths: number[][][], project: ReturnType<typeof directoryMapProjection>, close: boolean) {
  return paths.map(path => path.map(([longitude, latitude], index) => {
    const point = project(latitude, longitude);
    return `${index ? "L" : "M"}${point.x.toFixed(1)},${point.y.toFixed(1)}`;
  }).join("") + (close ? "Z" : "")).join("");
}

export default function DirectoryMap({ places }: { places: readonly MapPlace[] }) {
  const returnState = ownedListingSearchState(useLocation());
  const heading = useId();
  const selection = useId();
  const [chosen, choose] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const { locations, mapped, unmapped, excludedExamples } = useMemo(() => directoryMapLocations(places), [places]);
  const frame = useMemo(() => locations.length ? fitDirectoryMap(locations) : null, [locations]);
  const selected = locations.find(location => location.id === chosen) ?? locations[0];
  const project = useMemo(() => frame && directoryMapProjection(frame, zoom, zoom > 1 ? selected : undefined), [frame, selected, zoom]);
  const paths = useMemo(() => project && ({
    land: shape(geometry.quebec, project, true),
    lakes: shape(geometry.lakes, project, true),
    rivers: shape(geometry.rivers, project, false),
  }), [project]);

  return <section aria-labelledby={heading} className="space-y-3 rounded-2xl border bg-card p-3 sm:p-4">
    <h2 id={heading} className="font-heading text-lg font-semibold">Carte des résultats chargés</h2>
    {!project || !paths || !selected ? <div className="space-y-1 text-sm text-muted-foreground">
      <p role="status">Aucune fiche réelle avec des coordonnées valides à afficher sur la carte.</p>
      {unmapped > 0 && <p>{unmapped} {unmapped === 1 ? "fiche sans coordonnées valides reste accessible" : "fiches sans coordonnées valides restent accessibles"} dans Liste.</p>}
      {excludedExamples > 0 && <p>{excludedExamples} {excludedExamples === 1 ? "fiche de démonstration est" : "fiches de démonstration sont"} volontairement exclue{excludedExamples === 1 ? "" : "s"} de la carte.</p>}
      <p>Consultez les mêmes résultats dans Liste.</p>
    </div> : <>
      <p className="text-sm text-muted-foreground">
        {mapped} {mapped === 1 ? "fiche géolocalisée" : "fiches géolocalisées"} à {locations.length} {locations.length === 1 ? "emplacement" : "emplacements"}.
        {unmapped > 0 && <> {unmapped} {unmapped === 1 ? "fiche sans coordonnées reste accessible" : "fiches sans coordonnées restent accessibles"} dans Liste.</>}
        {excludedExamples > 0 && <> {excludedExamples} {excludedExamples === 1 ? "fiche de démonstration exclue" : "fiches de démonstration exclues"} de la carte.</>}
      </p>
      <div className="grid gap-3 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-2">
          <div className="relative isolate aspect-[18/11] w-full overflow-hidden rounded-xl border bg-slate-50 dark:bg-slate-950">
            <svg viewBox={`0 0 ${mapWidth} ${mapHeight}`} aria-hidden="true" className="absolute inset-0 h-full w-full" preserveAspectRatio="none">
              <path d={paths.land} fillRule="evenodd" className="fill-slate-200 stroke-slate-500/60 dark:fill-slate-800 dark:stroke-slate-300/50" strokeWidth={1.5} />
              <path d={paths.lakes} fillRule="evenodd" className="fill-sky-200 stroke-sky-600/40 dark:fill-sky-900" strokeWidth={1} />
              <path d={paths.rivers} fill="none" className="stroke-sky-500/70 dark:stroke-sky-300/60" strokeWidth={2} />
            </svg>
            {locations.map(location => {
              const { x, y } = project(location.latitude, location.longitude);
              if (x < 0 || x > mapWidth || y < 0 || y > mapHeight) return null;
              const first = location.places[0];
              const count = location.places.length;
              const active = selected.id === location.id;
              return <button
                key={location.id}
                type="button"
                aria-label={count === 1 ? `Afficher ${first.name} à ${first.city}`
                  : `Afficher ${count} fiches à ${first.city}, dont ${first.name}`}
                aria-controls={selection}
                aria-pressed={active}
                onClick={() => choose(location.id)}
                className={`absolute flex h-11 min-w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-background bg-primary p-2 text-xs font-bold text-primary-foreground shadow focus-visible:z-20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ${active ? "z-10 ring-2 ring-primary ring-offset-1" : ""}`}
                style={{ left: `${(100 * x) / mapWidth}%`, top: `${(100 * y) / mapHeight}%` }}
              >{count}</button>;
            })}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Button type="button" size="icon" variant="outline" aria-label="Dézoomer" disabled={zoom <= 1} onClick={() => setZoom(Math.max(1, zoom - 1))}><Minus size={16} aria-hidden="true" /></Button>
            <Button type="button" size="icon" variant="outline" aria-label="Zoomer" disabled={zoom >= 3} onClick={() => setZoom(Math.min(3, zoom + 1))}><Plus size={16} aria-hidden="true" /></Button>
            <Button type="button" size="sm" variant="ghost" disabled={zoom === 1} onClick={() => setZoom(1)}>Voir tous les emplacements</Button>
            <a className="ml-auto text-xs text-muted-foreground underline" href="https://www.naturalearthdata.com/about/terms-of-use/">Fond simplifié · Natural Earth</a>
          </div>
        </div>
        <section id={selection} aria-label="Fiches à l’emplacement choisi" aria-live="polite" className="min-w-0 space-y-2 rounded-xl border p-3">
          <h3 className="font-semibold">{selected.places.length === 1 ? "Fiche à cet emplacement" : `${selected.places.length} fiches au même emplacement`}</h3>
          <ul className="space-y-2">
            {selected.places.map(place => <li key={place.id} className="min-w-0 break-words">
              <Link className="inline-block font-medium text-primary underline underline-offset-2" to={ownedListingUrl(place.id)} state={returnState}>{place.name}</Link>
              <p className="text-sm text-muted-foreground">{[place.address, place.city].filter(Boolean).join(" · ")}</p>
            </li>)}
          </ul>
        </section>
      </div>
    </>}
  </section>;
}
