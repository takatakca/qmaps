import { useEffect, useId, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "react-router-dom";
import Seo from "@/components/Seo";
import OwnedGallery from "@/components/account/OwnedGallery";
import OwnedReviews from "@/components/account/OwnedReviews";
import OwnedWaitlistAvailability from "@/components/account/OwnedWaitlistAvailability";
import PublicListingAmenities from "@/components/business/PublicListingAmenities";
import PublicListingHours from "@/components/business/PublicListingHours";
import PublicListingMenu from "@/components/business/PublicListingMenu";
import PublicPlacePosts from "@/components/business/PublicPlacePosts";
import { Button } from "@/components/ui/button";
import { currentDirectoryAccount } from "@/hooks/useDirectoryAccount";
import { recordDirectoryVisit } from "@/lib/directoryVisit";
import { publicContentUrl } from "@/lib/businessContent";
import { isBusinessStatus, isPubliclyVisibleStatus, STATUS_LABELS } from "@/lib/businessStatus";
import { businessWebsite } from "@/lib/businessWebsite";
import { loadPublicPlace, QmapsRequestError } from "@/lib/ownedApi";
import { exampleListingTitle } from "@/lib/exampleListing";
import { flexsSourceCredit } from "@/lib/flexsSourceCredit";
import { ownedClaimReturnState, ownedListingClaimUrl, ownedListingPhotoUrl, ownedListingReturnToSearch, ownedListingReviewUrl, ownedListingUrl, ownedRecentDirectoryUrl } from "@/lib/ownedRoutes";
import { publicListingDirections } from "@/lib/publicListingDirections";

type Result = Awaited<ReturnType<typeof loadPublicPlace>> | { missing: boolean };

function DirectoryReturnLink({ state, city, className }: { state: unknown; city?: string; className: string }) {
  const to = ownedListingReturnToSearch(state, city);
  const [, section, , category] = to.pathname.split("/");
  const label = to.pathname === ownedRecentDirectoryUrl ? "Retour à l’historique"
    : section === "c" || (section === "city" && category) ? "Retour à la catégorie"
    : section === "city" ? "Retour à la ville" : "Retour à la recherche";
  return <Link className={className} to={to}>{label}</Link>;
}

function publicStorefrontAction(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { title, body, link_url } = value as Record<string, unknown>;
  const href = publicContentUrl(typeof link_url === "string" ? link_url : null);
  if (!href || typeof title !== "string" || !title.trim() || title.length > 100) return null;
  return { title, body: typeof body === "string" && body.length <= 2000 ? body : "", href };
}

function publicBusinessPhone(value: unknown) {
  if (typeof value !== "string" || value.length > 40 || /\p{Cc}/u.test(value)) return null;
  const label = value.trim();
  // Remove visual separators only. Legacy text, extensions and dial commands
  // are not usable as a simple telephone link.
  if (!/^\+?[0-9(][0-9 ().\u00a0\u202f-]*[0-9)]$/u.test(label)) return null;
  const number = label.replace(/\(([0-9]{1,6})\)/g, "$1").replace(/[ .\u00a0\u202f-]/gu, "");
  return /^(?:\+[1-9][0-9]{6,14}|[0-9]{7,15})$/.test(number) ? { label, href: "tel:" + number } : null;
}

function publicBusinessHistory(year: unknown, story: unknown) {
  const foundingYear = typeof year === "number" && Number.isInteger(year) && year >= 1000 &&
    year <= new Date().getFullYear() ? year : null;
  let text: string | null = null;
  if (typeof story === "string" && story.length <= 4000 && story.trim()) {
    const characters = Array.from(story);
    const hasForbiddenControls = characters.some(character => {
      const code = character.charCodeAt(0);
      return code !== 9 && code !== 10 && code !== 13 && (code <= 31 || (code >= 127 && code <= 159));
    });
    if (characters.length <= 2000 && !hasForbiddenControls) text = story;
  }
  return foundingYear === null && text === null ? null : { foundingYear, text };
}

export default function PublicOwnedListing({ id: requestedId, legacyUnavailable = false, retryLegacy, footer }: {
  id: string;
  legacyUnavailable?: boolean;
  retryLegacy?: () => Promise<void>;
  footer?: ReactNode;
}) {
  // The API accepts either spelling of a UUID and PostgreSQL returns lowercase.
  const id = requestedId.toLowerCase();
  const [loaded, setLoaded] = useState<{ id: string; result: Result } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const { state } = useLocation();
  const preview = useId();
  const cache = useQueryClient();
  useEffect(() => {
    const request = new AbortController();
    const { signal } = request;
    setLoaded(null);
    const listing = loadPublicPlace(id, signal);
    // Capture fresh identity when opening the listing, not after the detail
    // arrives: another tab may replace the cookie while either read is pending.
    const openingAccount = currentDirectoryAccount(signal).catch(() => null);
    void listing
      .then(detail => {
        if (signal.aborted) return;
        setLoaded({ id, result: detail });
        if (detail.credentials !== "same-origin" || detail.place.id !== id || exampleListingTitle(detail.place)) return;
        void openingAccount.then(async accountId => {
          if (!accountId || signal.aborted) return;
          // The API rejects this scope if the cookie no longer belongs to the
          // opening account. Never recover with the replacement user's ID.
          await recordDirectoryVisit(cache, id, accountId, signal);
        }).catch(() => { /* History must not interrupt viewing a public listing. */ });
      })
      .catch(error => {
        if (!signal.aborted) setLoaded({ id, result: { missing: error instanceof QmapsRequestError && error.status === 404 } });
      });
    return () => request.abort();
  }, [id, attempt, cache]);
  const result = loaded?.id === id ? loaded.result : null;
  if (!result) return <main className="mx-auto max-w-lg p-5" aria-busy="true">Chargement de la fiche…</main>;
  if ("missing" in result) {
    const unavailable = legacyUnavailable || !result.missing;
    return <main className="mx-auto max-w-lg space-y-3 p-5">
      {!unavailable && <Seo title="Commerce introuvable | QMAPS" canonicalPath={ownedListingUrl(id)} noindex />}
      <h1 className="text-xl font-bold">{unavailable ? "Impossible de charger la fiche" : "Commerce introuvable"}</h1>
      {unavailable && <Button onClick={() => {
        setAttempt(value => value + 1);
        if (legacyUnavailable) void retryLegacy?.();
      }}>Réessayer</Button>}
      <DirectoryReturnLink className="block underline" state={state} />
      {footer}
    </main>;
  }
  const place = result.place;
  const exampleTitle = exampleListingTitle(place);
  const name = exampleTitle ?? place.name;
  const credit = exampleTitle ? null : flexsSourceCredit(place.attributes);
  const isMatchingRealPlace = !exampleTitle && typeof place.id === "string" && place.id.toLowerCase() === id;
  const operating = place.operating_status;
  const activityNotice = isMatchingRealPlace && (operating === "temporarily_closed" || operating === "seasonal")
    ? STATUS_LABELS[operating].label : null;
  const mayLoadDirectorySections = isMatchingRealPlace && typeof place.name === "string" && place.name.trim() &&
    !exampleListingTitle({ id, name: place.name });
  const directions = isMatchingRealPlace ? publicListingDirections(place.latitude, place.longitude) : null;
  // Older APIs omit the status. A canonical link may still resolve after delisting.
  const listed = operating === undefined || (isBusinessStatus(operating) && isPubliclyVisibleStatus(operating));
  const storefront = isMatchingRealPlace && listed ? publicStorefrontAction(place.storefront_action) : null;
  const phone = isMatchingRealPlace ? publicBusinessPhone(place.phone) : null;
  const website = isMatchingRealPlace && typeof place.website === "string" ? businessWebsite(place.website) : null;
  const history = isMatchingRealPlace ? publicBusinessHistory(place.founding_year, place.business_history) : null;
  return <main className="mx-auto max-w-2xl space-y-6 px-5 py-6 pb-24">
    <Seo title={name + " · " + place.city + " | QMAPS"} description={place.description || name + " à " + place.city} canonicalPath={ownedListingUrl(id)} noindex={Boolean(exampleTitle)} />
    <DirectoryReturnLink className="text-sm underline" state={state} city={place.city} />
    <header className="space-y-2">
      <h1 className="font-heading text-3xl font-bold">{name}</h1>
      {exampleTitle && <p className="text-sm text-muted-foreground">Fiche d’exemple</p>}
      <p>{[place.address, place.city].filter(Boolean).join(" · ")}</p>
      {place.description && <p>{place.description}</p>}
    </header>
    {activityNotice && <section aria-label="État d’activité du commerce" className="rounded-lg border p-3 text-sm font-medium">
      <p>{activityNotice}</p>
    </section>}
    {(phone || website) && <section className="space-y-2" aria-label="Coordonnées du commerce">
      <h2 className="text-lg font-semibold">Coordonnées du commerce</h2>
      <div className="flex flex-wrap gap-2">
        {phone && <Button asChild variant="outline"><a href={phone.href}>Appeler le {phone.label}</a></Button>}
        {website && <Button asChild variant="outline">
          <a href={website} target="_blank" rel="noopener noreferrer">Visiter le site web</a>
        </Button>}
      </div>
    </section>}
    {storefront && <section className="space-y-2" aria-label="Bouton d’action du commerce">
      {storefront.body && <p className="whitespace-pre-wrap break-words">{storefront.body}</p>}
      <Button asChild><a href={storefront.href} target="_blank" rel="noopener noreferrer">{storefront.title}</a></Button>
    </section>}
    {credit && <aside className="space-y-1 rounded-xl border p-4 text-sm" aria-label="Provenance de la fiche">
      <p className="font-semibold">{credit.municipal ? "Fiche de source municipale" : "Fiche de base issue d’une source publique"}</p>
      <p>Source <a className="text-primary underline" href={credit.url}>{credit.label}</a>.</p>
      <p>{credit.municipal ? "Référence municipale" : "Référence de la source"} {credit.reference} · <a className="text-primary underline" href={credit.licenceUrl}>{credit.licenceLabel}</a></p>
      <p>Adaptation par FLEXS et QMAPS. Les horaires et l’exploitant actuel ne sont pas confirmés.</p>
      {credit.datasetNoticeUrl && <p><a className="text-primary underline" href={credit.datasetNoticeUrl}>Archive ODbL et attribution</a></p>}
    </aside>}
    <div className="flex flex-wrap gap-2">
      {!exampleTitle && <Button asChild><Link to={ownedListingReviewUrl(id)}>Écrire un avis</Link></Button>}
      {!exampleTitle && <Button asChild variant="outline"><Link to={ownedListingPhotoUrl(id)}>Ajouter une photo</Link></Button>}
      {directions && <Button asChild variant="outline">
        <a href={directions} target="_blank" rel="noopener noreferrer">Itinéraire dans Google Maps</a>
      </Button>}
      {isMatchingRealPlace &&
        <OwnedWaitlistAvailability place={place.id} publicCredentials={result.credentials} />}
      <Button asChild variant={exampleTitle ? "default" : "outline"}><Link to={"/compte?fiche=" + id}>Ouvrir cette fiche dans mon compte</Link></Button>
    </div>
    {!exampleTitle && place.claimable === true && <section className="space-y-2 rounded-lg border p-4" aria-label="Gestion de la fiche">
      <p>Vous représentez ce commerce? L’équipe QMAPS devra vérifier votre demande avant de vous donner accès à la fiche.</p>
      <Button asChild variant="outline"><Link to={ownedListingClaimUrl(id)} state={ownedClaimReturnState(state)}>Demander la gestion de cette fiche</Link></Button>
    </section>}
    {isMatchingRealPlace && <PublicListingHours weekly={place.hours_json} special={place.special_hours} />}
    {mayLoadDirectorySections && <PublicListingAmenities id={id} credentials={result.credentials} />}
    {mayLoadDirectorySections && place.menu_available === true &&
      <PublicListingMenu place={id} credentials={result.credentials} />}
    {history && <section className="space-y-2" aria-label="Histoire du commerce">
      <h2 className="text-lg font-semibold">Histoire du commerce</h2>
      {history.foundingYear !== null && <p>Fondé en {history.foundingYear}</p>}
      {history.text !== null && <p className="whitespace-pre-wrap break-words">{history.text}</p>}
    </section>}
    {!exampleTitle && <PublicPlacePosts key={id + ":" + result.credentials} id={id} credentials={result.credentials} />}
    <OwnedGallery place={id} viewer={preview} publicCredentials={result.credentials} readOnly />
    <OwnedReviews place={id} viewer={preview} publicCredentials={result.credentials} owner={false} readOnly />
    {footer}
  </main>;
}
