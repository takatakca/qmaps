import { directoryCandidateKey, directoryPreferenceKey } from "@/hooks/useRecommendedBusinesses";
import { currentDirectoryAccount } from "@/hooks/useDirectoryAccount";
import {
  OwnedReportReceiptScope,
  PublisherModeration,
  PublicationTerms,
} from "@/components/account/PublisherModeration";
import { OwnedClosure, ClosureQueue } from "@/components/account/OwnedClosure";
import ClaimListingReturn from "@/components/account/ClaimListingReturn";
import { ClaimQueue, OwnedClaim, OwnedClaimDecisionScope, OwnedClaimDraftScope, OwnedClaimStatusLink, OwnedUnavailableClaimHistory } from "@/components/account/OwnedClaims";
import OwnedTransferQueue, { OwnedTransferReceiptScope } from "@/components/account/OwnedTransferQueue";
import PhotoModeration from "@/components/account/PhotoModeration";
import OwnedGallery from "@/components/account/OwnedGallery";
import OwnedPlaceCreation from "@/components/account/OwnedPlaceCreation";
import OwnedPlaceProfile, { type OwnedProfile } from "@/components/account/OwnedPlaceProfile";
import OwnedPlaceHistory from "@/components/account/OwnedPlaceHistory";
import OwnedPlaceContact from "@/components/account/OwnedPlaceContact";
import OwnedStorefrontAction from "@/components/account/OwnedStorefrontAction";
import OwnedMenuDraft from "@/components/account/OwnedMenuDraft";
import OwnedMenuAvailability from "@/components/account/OwnedMenuAvailability";
import OwnedOperatingStatus from "@/components/account/OwnedOperatingStatus";
import OwnedPlaceAddress, { type OwnedAddress } from "@/components/account/OwnedPlaceAddress";
import OwnedPlaceCategories from "@/components/account/OwnedPlaceCategories";
import OwnedPlaceHours from "@/components/account/OwnedPlaceHours";
import OwnedPlaceAmenities from "@/components/account/OwnedPlaceAmenities";
import OwnedPlaceAttributes from "@/components/account/OwnedPlaceAttributes";
import OwnedPlaceSpecialHours from "@/components/account/OwnedPlaceSpecialHours";
import OwnedPublicListingLink from "@/components/account/OwnedPublicListingLink";
import OwnedWaitlistQueue from "@/components/account/OwnedWaitlistQueue";
import OwnedWaitlistSettings from "@/components/account/OwnedWaitlistSettings";
import OwnClaimHistory from "@/components/account/OwnClaimHistory";
import OwnedReviewHistory from "@/components/account/OwnedReviewHistory";
import OwnedConversations from "@/components/account/OwnedConversations";
import OwnedPublisherBlocks from "@/components/account/OwnedPublisherBlocks";
import OwnedReviews from "@/components/account/OwnedReviews";
import MerchantReviews from "@/components/merchant/MerchantReviews";
import OwnedWaitlistAvailability from "@/components/account/OwnedWaitlistAvailability";
import { OwnedMerchantPosts, OwnedPostWithdrawalScope } from "@/components/account/OwnedPostWithdrawal";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type Dispatch, type FormEvent, type ReactNode, type SetStateAction } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useIsFetching, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Bookmark, Building2, Database, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import OwnedLogin from "@/components/account/OwnedLogin";
import { recordDirectoryVisit } from "@/lib/directoryVisit";
import { exampleListingTitle } from "@/lib/exampleListing";
import { exampleListings } from "@/lib/ownedListingIdentity.mjs";
import { ownedAdminQueryKey } from "@/lib/ownedAdminQueries";
import { postBodyLimit, postTextLength, postTitleLimit, validNewPostText } from "@/lib/ownedPostText";
import {
  isMerchantReviewsPath, ownedAccountUrl, ownedClaimHistoryUrl, ownedConversationsUrl, ownedFavoritesUrl, ownedListingManageUrl, ownedListingReviewManagementUrl, ownedListingUrl, ownedMerchantUrl, ownedPublisherBlocksUrl, ownedReviewHistoryUrl, wantsOwnedReviewHistory, wantsOwnedClaim, wantsOwnedFavoritesTab,
  wantsOwnedClaimHistory, wantsOwnedConversations, wantsOwnedListingManagement, wantsOwnedListingReviewManagement, wantsOwnedMerchantTab, wantsOwnedPhoto, wantsOwnedPublisherBlocks, wantsOwnedReview, wantsOwnedSignup, wantsOwnedWaitlist,
} from "@/lib/ownedRoutes";
import {
  ownedApi,
  ownedApiWithDeadline,
  QmapsRequestError,
  withOwnedRequestDeadline,
  type QmapsUser,
  type QmapsPlace,
} from "@/lib/ownedApi";

function DashboardVersion({ userId, component }: { userId: string; component: "web" | "api" }) {
  const version = useQuery({
    queryKey: [...ownedAdminQueryKey(userId), "release", component],
    queryFn: ({ signal }) => withOwnedRequestDeadline(signal, async bounded => {
      const path = component === "web" ? "/qmaps-release.json" : "/api/v1/release";
      const response = await fetch(path, { cache: "no-store", credentials: "omit", redirect: "error", signal: bounded });
      if (!response.ok || response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
        throw new Error("Version non vérifiée");
      }
      const data: unknown = await response.json();
      if (!data || typeof data !== "object" || !("sha" in data) || typeof data.sha !== "string" || !/^[a-f0-9]{40}$/.test(data.sha) ||
          (component === "api" && (!("service" in data) || data.service !== "QMAPS" || !("component" in data) || data.component !== "api"))) {
        throw new Error("Version non vérifiée");
      }
      return data.sha;
    }),
    networkMode: "always",
    retry: false,
  });
  return <div>
    <dt className="font-semibold">{component === "web" ? "Version web" : "Version API"}</dt>
    <dd>{version.isPending || version.isFetching ? "Vérification…" : version.isError ? "Non vérifiée" : (
      <a className="break-all font-mono underline" href={"https://github.com/takatakca/qmaps/commit/" + version.data}>
        {version.data}
      </a>
    )}</dd>
  </div>;
}

const consoleSessionRefused = (error: unknown): error is QmapsRequestError => error instanceof QmapsRequestError &&
  (error.status === 401 || error.status === 403 || (error.status === 409 && error.message === "Session modifiée"));

function Console({ userId, onVerifySession }: {
  userId: string; onVerifySession: (signal: AbortSignal) => Promise<boolean>;
}) {
  const cache = useQueryClient();
  const refusedAccess = useRef<QmapsRequestError | null>(null);
  const sessionCheck = useRef<AbortController | null>(null);
  const [verifyingSession, setVerifyingSession] = useState(false);
  const [sessionCheckFailed, setSessionCheckFailed] = useState(false);
  useEffect(() => () => sessionCheck.current?.abort(), []);
  const adminQueries = { queryKey: ownedAdminQueryKey(userId), type: "active" as const };
  const refreshing = useIsFetching(adminQueries) > 0;
  const status = useQuery({
    queryKey: [...adminQueries.queryKey, "overview"],
    queryFn: async ({ signal }) => {
      if (refusedAccess.current) throw refusedAccess.current;
      try {
        return await ownedApiWithDeadline<{
          places: number;
          accounts: number;
          media: number;
          database: string;
          owner_transfers_available?: boolean;
          owner_transfer_create_available?: boolean;
          owner_transfer_paging_available?: boolean;
          claim_rejection_reason_available?: boolean;
          claim_decision_history_available?: boolean;
          listing_report_receipt_available?: boolean;
          photo_report_paging_available?: boolean;
        }>("console?" + new URLSearchParams({ account: userId }), signal);
      } catch (error) {
        // A background refresh is not a verification of the browser account.
        if (!signal.aborted && consoleSessionRefused(error)) refusedAccess.current = error;
        throw error;
      }
    },
    refetchOnWindowFocus: query => !consoleSessionRefused(query.state.error),
    refetchOnReconnect: query => !consoleSessionRefused(query.state.error),
    gcTime: 0,
    retry: false,
  });
  async function verifyAccess() {
    if (sessionCheck.current) return;
    const request = new AbortController();
    sessionCheck.current = request;
    setVerifyingSession(true);
    setSessionCheckFailed(false);
    try {
      if (await onVerifySession(request.signal) && !request.signal.aborted) {
        refusedAccess.current = null;
        await status.refetch();
      }
    } catch {
      if (!request.signal.aborted) setSessionCheckFailed(true);
    } finally {
      sessionCheck.current = null;
      if (!request.signal.aborted) setVerifyingSession(false);
    }
  }
  if (status.isPending || (status.isError && status.isFetching)) {
    return <p role="status">Vérification des accès…</p>;
  }
  if (status.isError) {
    const code = status.error instanceof QmapsRequestError ? status.error.status : null;
    const retryable = code === null || code === 408 || code === 429 || code >= 500;
    return <section className="space-y-2">
      <p role="alert">{sessionCheckFailed ? "Impossible de vérifier votre connexion." : status.error.message}</p>
      {consoleSessionRefused(status.error) && <Button type="button" variant="outline" disabled={verifyingSession}
        onClick={() => void verifyAccess()}>
        Vérifier ma connexion
      </Button>}
      {retryable && <Button type="button" variant="outline" onClick={() => void status.refetch()}>
        Réessayer de vérifier les accès
      </Button>}
    </section>;
  }
  const photoPagingAvailable = status.data.photo_report_paging_available === true;
  return (
    <section className="space-y-5">
      <h2 className="text-2xl font-bold">État de la plateforme</h2>
      <div className="grid gap-3 sm:grid-cols-3">
        {[
          [Building2, "Commerces", status.data.places],
          [Users, "Comptes", status.data.accounts],
          [Database, "Médias", status.data.media],
        ].map(([Symbol, label, n]) => {
          const Icon = Symbol as typeof Building2;
          return (
            <Card key={String(label)} className="space-y-2 p-4">
              <Icon aria-hidden size={18} />
              <p className="text-sm">{String(label)}</p>
              <p className="text-3xl font-bold">{String(n)}</p>
            </Card>
          );
        })}
      </div>
      <p>Base de données · {status.data.database}</p>
      <Button asChild variant="outline">
        <a href="#moderation">Signalements et modération</a>
      </Button>
      <section id="moderation" aria-labelledby="moderation-title" tabIndex={-1} className="scroll-mt-4 space-y-5">
        <h2 id="moderation-title" className="text-2xl font-bold">Modération de l’annuaire QMAPS</h2>
        <PublisherModeration key={"listing-reports:" + userId} userId={userId} onVerifySession={onVerifySession}
          receiptAvailable={status.data.listing_report_receipt_available === true} />
        <PhotoModeration key={userId + ":" + photoPagingAvailable} userId={userId} onVerifySession={onVerifySession}
          pagingAvailable={photoPagingAvailable} />
      </section>
      <ClosureQueue userId={userId} onVerifySession={onVerifySession} />
      <ClaimQueue key={userId} userId={userId} onVerifySession={onVerifySession}
        rejectionReasonAvailable={status.data.claim_rejection_reason_available === true}
        decisionHistoryAvailable={status.data.claim_decision_history_available === true} />
      {status.data.owner_transfers_available === true && <OwnedTransferQueue userId={userId} onVerifySession={onVerifySession}
        creationAvailable={status.data.owner_transfer_create_available === true}
        pagingAvailable={status.data.owner_transfer_paging_available === true} />}
      <dl aria-label="Versions QMAPS" className="space-y-2 text-sm">
        <DashboardVersion userId={userId} component="web" />
        <DashboardVersion userId={userId} component="api" />
      </dl>
      <Button onClick={() => void cache.refetchQueries(adminQueries)} variant="outline" disabled={refreshing}>
        {refreshing ? "Actualisation…" : "Actualiser"}
      </Button>
    </section>
  );
}

type MarketplaceTab = "catalogue" | "saved" | "merchant";
const workspaceTabUrl: Record<MarketplaceTab, string> = {
  catalogue: ownedAccountUrl, saved: ownedFavoritesUrl, merchant: ownedMerchantUrl,
};
type PostDraft = { title: string; body: string };
type PostAttempt = PostDraft & { requestId: string; savedDraft: string | null; sessionRequired?: true };
type PublishedPost = PostDraft & { id: string };
type PostFeedback = { text: string; failed: boolean };
type FeedbackByListing = Record<string, PostFeedback | null>;
const PostFeedbackContext = createContext<[FeedbackByListing, Dispatch<SetStateAction<FeedbackByListing>>] | null>(null);
function PostFeedbackScope({ children }: { children: ReactNode }) {
  // The route may exit the editor before its receipt arrives. Keep the receipt
  // for the exact account/listing even after the mounted editor changes.
  const feedback = useState<FeedbackByListing>({});
  return <PostFeedbackContext.Provider value={feedback}>{children}</PostFeedbackContext.Provider>;
}
const postAttemptKey = (draftKey: string) => draftKey + ":envoi";
const postListKey = (placeId?: string) => ["qmaps-owned-posts", placeId] as const;
const postDraftKey = (account: string, place: string) =>
  `qmaps:post-draft:${encodeURIComponent(account)}:${encodeURIComponent(place)}`;

function readPostDraft(key: string): { text: PostDraft; stored: string } | null {
  try {
    const stored = sessionStorage.getItem(key);
    if (!stored) return null;
    const text = JSON.parse(stored);
    if (typeof text?.title === "string" && postTextLength(text.title) <= postTitleLimit &&
        typeof text.body === "string" && postTextLength(text.body) <= postBodyLimit) return { text, stored };
  } catch { /* An unavailable or invalid local draft is not a publication. */ }
  return null;
}

function readPostAttempt(draftKey: string): PostAttempt | null {
  try {
    const stored = sessionStorage.getItem(postAttemptKey(draftKey));
    if (!stored || stored.length > 25000) return null;
    const value = JSON.parse(stored);
    if (nativePlaceId(value?.requestId) && typeof value.title === "string" && postTextLength(value.title) <= postTitleLimit &&
        typeof value.body === "string" && postTextLength(value.body) <= postBodyLimit &&
        (value.savedDraft === null || typeof value.savedDraft === "string") &&
        (value.sessionRequired === undefined || value.sessionRequired === true)) return value;
  } catch { /* An inaccessible local receipt does not confirm a publication. */ }
  return null;
}

async function readPublishedPosts(place: string, signal: AbortSignal) {
  const rows = await ownedApiWithDeadline<PublishedPost[]>("places/" + encodeURIComponent(place) + "/posts", signal);
  if (!Array.isArray(rows) || rows.some(row => !row || typeof row.id !== "string" ||
      typeof row.title !== "string" || typeof row.body !== "string")) {
    throw new Error("Impossible de vérifier les actualités publiées.");
  }
  return rows;
}

function formMatchesPost(form: HTMLFormElement, draft: PostDraft) {
  return form.querySelector<HTMLInputElement>('input[name="title"]')?.value.trim() === draft.title &&
    form.querySelector<HTMLTextAreaElement>('textarea[name="body"]')?.value.trim() === draft.body;
}

function clearPostForm(form: HTMLFormElement) {
  const title = form.querySelector<HTMLInputElement>('input[name="title"]');
  const body = form.querySelector<HTMLTextAreaElement>('textarea[name="body"]');
  if (title) title.defaultValue = title.value = "";
  if (body) body.defaultValue = body.value = "";
}

const nativePlaceId = (value: unknown) => typeof value === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)
  ? value.toLowerCase() : null;
const merchantCatalogueSessionRefused = (error: unknown): error is QmapsRequestError => error instanceof QmapsRequestError &&
  (error.status === 401 || (error.status === 409 && error.message === "Session modifiée"));
const merchantPlaceQuery = (account: string) => ({
  queryKey: ["qmaps-owned-places", account, "merchant"] as const,
  queryFn: async ({ signal }: { signal: AbortSignal }) => {
    const places = await ownedApiWithDeadline<QmapsPlace[]>("me/places?" + new URLSearchParams({ account }), signal);
    if (!Array.isArray(places) || places.some(place => !place || typeof place.id !== "string"))
      throw new Error("Impossible de vérifier vos commerces.");
    return places;
  },
  staleTime: 0,
  networkMode: "always" as const,
  retry: false as const,
});

function Marketplace({ user, initialPlace = null, initialTab = "catalogue", reviewEntry = false, followClaimFor, managedEntry = false,
  onProfileMissing, onVerifySession }: {
  user: QmapsUser;
  initialPlace?: QmapsPlace | null;
  initialTab?: MarketplaceTab;
  reviewEntry?: boolean;
  followClaimFor?: string;
  managedEntry?: boolean;
  onProfileMissing?: () => Promise<boolean>;
  onVerifySession: () => void;
}) {
  const cache = useQueryClient();
  const navigate = useNavigate();
  const { key: routeKey } = useLocation();
  const [tab, setTab] = useState<MarketplaceTab>(initialTab);
  const [term, setTerm] = useState(""),
    [city, setCity] = useState(""),
    [search, setSearch] = useState({ q: "", city: "" }),
    [selected, setSelected] = useState<QmapsPlace | null>(initialPlace);
  const [removedSelection, setRemovedSelection] = useState<string | null>(null);
  const [note, setNote] = useState(""),
    [busy, setBusy] = useState(false);
  const [creationReceipt, setCreationReceipt] = useState<string | null>(null);
  const [feedbackByListing, setFeedbackByListing] = useContext(PostFeedbackContext)!;
  function setPostFeedback(key: string, feedback: PostFeedback | null) {
    setFeedbackByListing(previous => ({ ...previous, [key]: feedback }));
  }
  const postSubmission = useRef(false);
  const postSessionCheck = useRef<AbortController | null>(null);
  const [postAttempts, setPostAttempts] = useState<Record<string, PostAttempt | null>>({});
  const [postReview, setPostReview] = useState<{
    requestId: string; mode: "checked" | "matching" | "resumed"; restoredSession?: true;
  } | null>(null);
  const [bookmarkPending, setBookmarkPending] = useState(false);
  const [unconfirmedBookmarks, setUnconfirmedBookmarks] = useState(new Map<string, boolean>());
  const bookmarkSubmission = useRef<AbortController | null>(null);
  const selectionRevision = useRef(0);
  const selectedRevision = selectionRevision.current;
  const updateSelectedProfile = useCallback((verified: OwnedProfile) => {
    const description = verified.description ?? undefined;
    setSelected(current => selectedRevision === selectionRevision.current && current?.id === verified.id &&
      (current.name !== verified.name || current.description !== description)
      ? { ...current, name: verified.name, description } : current);
  }, [selectedRevision]);
  const updateSelectedAddress = useCallback((verified: OwnedAddress) => {
    const city = verified.city ?? "";
    const address = verified.address ?? undefined;
    setSelected(current => selectedRevision === selectionRevision.current && current?.id === verified.id &&
      (current.city !== city || current.address !== address) ? { ...current, city, address } : current);
  }, [selectedRevision]);
  const catalogueVisit = useRef<{ id: string; request: AbortController } | null>(null);
  const stopCatalogueVisit = useCallback(() => {
    catalogueVisit.current?.request.abort();
    catalogueVisit.current = null;
  }, []);
  useEffect(() => () => {
    stopCatalogueVisit();
    postSessionCheck.current?.abort();
    bookmarkSubmission.current?.abort();
  }, [stopCatalogueVisit, routeKey, user.id]);
  function visitCataloguePlace(place: QmapsPlace) {
    if (tab !== "catalogue" || reviewEntry || exampleListingTitle(place)) return;
    const id = nativePlaceId(place.id);
    if (!id || id !== place.id || catalogueVisit.current?.id === id) return;
    stopCatalogueVisit();
    const request = new AbortController();
    catalogueVisit.current = { id, request };
    // The exact account rendered here is the only allowed scope even when
    // another tab replaces the browser session before the PUT reaches QMAPS.
    void recordDirectoryVisit(cache, id, user.id, request.signal);
  }
  const bookmarkAccount = new URLSearchParams({ account: user.id });
  const bookmarksPath = "me/bookmarks?" + bookmarkAccount;
  const bookmarksKey = ["qmaps-owned-places", user.id, "saved"] as const;
  const publicBookmarksKey = ["qmaps-public-bookmarks", user.id] as const;
  const list = useQuery<QmapsPlace[]>(tab === "merchant" ? merchantPlaceQuery(user.id) : {
    queryKey: ["qmaps-owned-places", user.id, tab, search] as const,
    queryFn: ({ signal }) => ownedApiWithDeadline<QmapsPlace[]>(
      tab === "saved" ? bookmarksPath : "places?" + new URLSearchParams(search),
      signal,
    ),
    networkMode: "always",
    retry: false,
  });
  const merchantSessionRefusal = tab === "merchant" && merchantCatalogueSessionRefused(list.error) ? list.error : null;
  const managedPlace = tab === "merchant" && selected && list.isSuccess && list.isFetchedAfterMount
    ? list.data.find(place => place.id === selected.id) : undefined;
  const missingSelectedGrant = !managedEntry && tab === "merchant" && selected &&
    list.isSuccess && list.isFetchedAfterMount && !managedPlace ? selected.id : null;
  const selectedGrantRemoved = missingSelectedGrant !== null || (selected !== null && removedSelection === selected.id);
  useEffect(() => {
    if (missingSelectedGrant === null) return;
    // A later pending or failed read cannot restore a grant whose removal was confirmed.
    setRemovedSelection(missingSelectedGrant);
    postSessionCheck.current?.abort();
  }, [missingSelectedGrant]);
  // These callbacks are dependencies of the editors' initial reads. Refreshing
  // the catalogue must not restart a section read that returned 404.
  const refreshList = list.refetch;
  const selectedId = selected?.id;
  const checkManagement = useCallback(async () => {
    if (onProfileMissing) return onProfileMissing();
    if (!selectedId) return false;
    const latest = await refreshList();
    return latest.isSuccess && latest.data.some(item => item.id === selectedId);
  }, [onProfileMissing, refreshList, selectedId]);
  // The waitlist, menu, storefront and post editors unmount if their catalogue becomes unavailable.
  // Keep the outcome here only until a fresh catalogue or a different selection.
  const [catalogueCheck, setCatalogueCheck] = useState<"waitlistRefused" | "waitlistUnconfirmed" | "section" | null>(null);
  useEffect(() => setCatalogueCheck(null), [list.dataUpdatedAt, selectedRevision]);
  function checkWaitlistManagement(refused: boolean) {
    setCatalogueCheck(refused ? "waitlistRefused" : "waitlistUnconfirmed");
    return checkManagement();
  }
  const checkSectionManagement = useCallback(() => {
    setCatalogueCheck("section");
    return checkManagement();
  }, [checkManagement]);
  const postsPlace = merchantSessionRefusal || selectedGrantRemoved ? undefined : selected?.id;
  const posts = useQuery({
    queryKey: postListKey(postsPlace),
    enabled: !!postsPlace,
    networkMode: "always",
    retry: false,
    queryFn: ({ signal }) => readPublishedPosts(postsPlace!, signal),
  });
  const go = (next: typeof tab) => {
    stopCatalogueVisit();
    // Leaving an exact management link must clear it before selecting another listing.
    if (managedEntry) {
      navigate(workspaceTabUrl[next]);
      return;
    }
    selectionRevision.current++;
    setTab(next);
    setSelected(null);
    setRemovedSelection(null);
    setNote("");
  };
  function returnToListings() {
    if (managedEntry) {
      go("merchant");
      return;
    }
    stopCatalogueVisit();
    selectionRevision.current++;
    setSelected(null);
    setRemovedSelection(null);
  }
  async function changeBookmark(place: QmapsPlace) {
    if (bookmarkSubmission.current) return;
    const operation = new AbortController();
    const { signal } = operation;
    bookmarkSubmission.current = operation;
    setBookmarkPending(true);
    setNote("");
    const revision = selectionRevision.current;
    const previous = unconfirmedBookmarks.get(place.id);
    const remove = previous ?? (tab === "saved");
    const unconfirmed = "La modification du favori n’a pas été confirmée.";
    function showBookmarkResult(message: string, removed = false) {
      if (signal.aborted || selectionRevision.current !== revision) return;
      if (removed && tab === "saved") setSelected(null);
      setNote(message);
    }
    async function readBookmark() {
      try {
        const rows = await ownedApiWithDeadline<QmapsPlace[]>(bookmarksPath, signal, "GET", undefined, 200);
        if (!Array.isArray(rows) || rows.some(row => !row || typeof row.id !== "string" || nativePlaceId(row.id) !== row.id ||
            typeof row.name !== "string" || typeof row.city !== "string")) throw new Error(unconfirmed);
        await Promise.all([
          cache.cancelQueries({ queryKey: bookmarksKey }),
          cache.cancelQueries({ queryKey: publicBookmarksKey, exact: true }),
        ]);
        if (signal.aborted) return;
        cache.setQueriesData({ queryKey: bookmarksKey }, rows);
        cache.setQueriesData({ queryKey: publicBookmarksKey, exact: true }, rows);
        setUnconfirmedBookmarks(current => {
          const next = new Map(current);
          next.delete(place.id);
          return next;
        });
        // This verifies the currently visible favorite, independently of the write's receipt.
        const present = rows.some(row => row.id === place.id);
        if (present === remove) showBookmarkResult(unconfirmed);
        else showBookmarkResult(present ? "Cette fiche figure dans vos favoris."
          : "Cette fiche ne figure plus dans vos favoris.", !present);
      } catch {
        showBookmarkResult(unconfirmed);
      }
    }
    try {
      if (previous !== undefined) {
        await readBookmark();
        return;
      }
      // Recheck the viewer and bind the expected account to the write.
      if (await withOwnedRequestDeadline(signal, currentDirectoryAccount) !== user.id)
        throw new QmapsRequestError(409, "Session modifiée. Rechargez la page avant de réessayer.");
      try {
        await ownedApiWithDeadline("places/" + place.id + "/bookmark?" + bookmarkAccount, signal,
          remove ? "DELETE" : "PUT", undefined, 204);
      } catch (error) {
        if (!(error instanceof QmapsRequestError) || error.status !== 408 || signal.aborted) throw error;
        setUnconfirmedBookmarks(current => new Map(current).set(place.id, remove));
        await readBookmark();
        return;
      }
      if (signal.aborted) return;
      showBookmarkResult(remove ? "Favori retiré" : "Fiche enregistrée", remove);
      void cache.invalidateQueries({ queryKey: publicBookmarksKey, exact: true });
      void cache.invalidateQueries({ queryKey: bookmarksKey });
    } catch (error) {
      const message = error instanceof QmapsRequestError && error.message !== "Réponse QMAPS non confirmée."
        ? error.message : unconfirmed;
      showBookmarkResult(message);
    } finally {
      if (bookmarkSubmission.current === operation) {
        bookmarkSubmission.current = null;
        setBookmarkPending(false);
      }
    }
  }
  const form = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    return new FormData(event.currentTarget);
  };
  const selectedExampleTitle = selected && exampleListingTitle(selected);
  const waitlistQueueAvailable = managedPlace?.waitlist_queue_available === true;
  const draftKey = tab === "merchant" && selected && !selectedExampleTitle && !selectedGrantRemoved
    ? postDraftKey(user.id, selected.id) : null;
  const postFeedback = draftKey ? feedbackByListing[draftKey] : null;
  const storedDraft = draftKey ? readPostDraft(draftKey) : null;
  const postAttempt = draftKey
    ? (Object.prototype.hasOwnProperty.call(postAttempts, draftKey) ? postAttempts[draftKey] : readPostAttempt(draftKey)) : null;
  const requiresPostSession = postAttempt?.sessionRequired === true;
  const matchingReview = postReview?.requestId === postAttempt?.requestId ? postReview : null;
  const mode = requiresPostSession ? null : matchingReview?.mode;
  const holdPublication = list.isRefetchError || Boolean(postAttempt && (requiresPostSession || mode !== "resumed"));
  const editorDraft = matchingReview?.restoredSession ? postAttempt : storedDraft?.text ?? postAttempt;

  function savePostAttempt(key: string, attempt: PostAttempt) {
    setPostAttempts(previous => ({ ...previous, [key]: attempt }));
    try { sessionStorage.setItem(postAttemptKey(key), JSON.stringify(attempt)); }
    catch { /* Still hold the current form if local storage is unavailable. */ }
  }

  function clearPostAttempt(key: string, attempt: PostAttempt) {
    setPostAttempts(previous => previous[key] && previous[key].requestId !== attempt.requestId
      ? previous : { ...previous, [key]: null });
    try {
      if (readPostAttempt(key)?.requestId === attempt.requestId) sessionStorage.removeItem(postAttemptKey(key));
    } catch { /* Storage failure does not change the receipt. */ }
  }

  function removeExactDraft(key: string, attempt: PostAttempt) {
    try {
      const local = readPostDraft(key);
      if (local && local.stored === attempt.savedDraft && local.text.title.trim() === attempt.title &&
          local.text.body.trim() === attempt.body) sessionStorage.removeItem(key);
    } catch { /* A local storage failure must not affect publication. */ }
  }

  function confirmPost(key: string, attempt: PostAttempt, form: HTMLFormElement) {
    clearPostAttempt(key, attempt);
    removeExactDraft(key, attempt);
    if (formMatchesPost(form, attempt)) clearPostForm(form);
    setPostFeedback(key, { text: "Actualité publiée", failed: false });
  }

  async function reviewPost(key: string, place: string, attempt: PostAttempt, form: HTMLFormElement) {
    const queryKey = postListKey(place);
    try {
      await cache.cancelQueries({ queryKey, exact: true });
      const published = await cache.fetchQuery({
        queryKey, queryFn: ({ signal }) => readPublishedPosts(place, signal), networkMode: "always", staleTime: 0, retry: false,
      });
      const matches = (row: PublishedPost) => row.title === attempt.title && row.body === attempt.body;
      if (published.some(row => row.id === attempt.requestId && matches(row))) return confirmPost(key, attempt, form);
      const mode = published.some(matches) ? "matching" : "checked";
      if (attempt.sessionRequired) {
        savePostAttempt(key, { ...attempt, sessionRequired: undefined });
        setPostFeedback(key, null);
        setPostReview({ requestId: attempt.requestId, mode, restoredSession: true });
      } else setPostReview({ requestId: attempt.requestId, mode });
    } catch {
      setPostReview(null);
      setPostFeedback(key, { text: "Impossible de vérifier les actualités. Votre saisie est conservée.", failed: true });
    }
  }

  async function verifyPendingPost(key: string, place: string, attempt: PostAttempt, form: HTMLFormElement) {
    if (postSubmission.current) return;
    postSubmission.current = true;
    setBusy(true);
    try {
      if (attempt.sessionRequired) {
        const request = new AbortController();
        postSessionCheck.current = request;
        const revision = selectionRevision.current;
        const current = await readBrowserAccount(request.signal).catch(() => null);
        if (request.signal.aborted || selectionRevision.current !== revision) return;
        if (current?.id !== user.id) {
          setPostFeedback(key, {
            failed: true,
            text: current ? "Le compte a changé. Reconnectez-vous au compte d’origine pour vérifier cet envoi."
              : "Connexion non confirmée. Reconnectez-vous au compte d’origine pour vérifier cet envoi.",
          });
          return;
        }
      }
      await reviewPost(key, place, attempt, form);
    } finally {
      postSessionCheck.current = null;
      postSubmission.current = false;
      setBusy(false);
    }
  }

  async function publishPost(key: string, place: string, form: HTMLFormElement) {
    if (busy || postSubmission.current || holdPublication) return;
    const title = form.querySelector<HTMLInputElement>('input[name="title"]')?.value.trim() ?? "";
    const body = form.querySelector<HTMLTextAreaElement>('textarea[name="body"]')?.value.trim() ?? "";
    if (!title || !body) {
      setPostFeedback(key, { text: "Indiquez un titre et un texte avant de publier.", failed: true });
      return;
    }
    if (!validNewPostText(title, postTitleLimit) || !validNewPostText(body, postBodyLimit)) {
      setPostFeedback(key, { failed: true,
        text: "Vérifiez les caractères saisis. Le titre est limité à 100 caractères et le texte à 2 000." });
      return;
    }
    const continuing = postAttempt?.title === title && postAttempt.body === body ? postAttempt : null;
    const requestId = continuing?.requestId ?? crypto.randomUUID();
    const attempt = { requestId, title, body, savedDraft: readPostDraft(key)?.stored ?? null };
    postSubmission.current = true;
    setBusy(true);
    setNote("");
    setPostFeedback(key, null);
    setPostReview(null);
    savePostAttempt(key, attempt);
    try {
      try {
        const resource = "places/" + encodeURIComponent(place) + "/posts?" + new URLSearchParams({ account: user.id });
        const published = await withOwnedRequestDeadline(undefined, signal =>
          ownedApi<{ id?: unknown; title?: unknown }>(resource, "POST", { title, body, requestId }, signal));
        // Older releases still return a direct receipt with the actual
        // identifier and exact title, but do not reuse our request ID.
        if (!nativePlaceId(published?.id) || published.title !== title) throw new Error("Publication non confirmée");
      } catch (error) {
        // A refusal only settles this POST. Reusing an uncertain reference
        // still requires verifying the original publication.
        if (!continuing && error instanceof QmapsRequestError && error.status === 503 &&
            error.code === "post_publication_not_attempted") {
          clearPostAttempt(key, attempt);
          setPostFeedback(key, {
            failed: true,
            text: "La publication n’a pas commencé. Votre saisie est conservée. Vous pouvez réessayer.",
          });
          return;
        }
        const ambiguous = !(error instanceof QmapsRequestError) || error.status === 408 || error.status >= 500;
        setPostFeedback(key, {
          failed: true,
          text: ambiguous ? "La publication n’a pas pu être confirmée. Votre saisie est conservée." : error.message,
        });
        if (ambiguous) await reviewPost(key, place, attempt, form);
        else if (error.status === 403) {
          // A 403 may also mean missing publication terms. Only the current
          // account’s catalogue can establish whether ownership changed.
          if (!continuing) clearPostAttempt(key, attempt);
          if (form.isConnected && selectionRevision.current === selectedRevision) await checkSectionManagement();
        } else if (continuing && (error.status === 401 || (error.status === 409 && error.message === "Session modifiée"))) {
          savePostAttempt(key, { ...attempt, sessionRequired: true });
        } else clearPostAttempt(key, attempt);
        return;
      }
      confirmPost(key, attempt, form);
      const exact = { queryKey: postListKey(place), exact: true };
      await cache.cancelQueries(exact);
      void cache.invalidateQueries(exact);
    } finally {
      postSubmission.current = false;
      setBusy(false);
    }
  }

  const reviewMode = reviewEntry && tab === "catalogue";
  const places = (list.data ?? []).filter(place => !reviewMode || !exampleListingTitle(place));
  const reviews = selected && <OwnedReviews
    key={selected.id}
    place={selected.id}
    owner={tab === "merchant"}
    viewer={user.id}
    ownerPaging={selected.owner_review_paging_available === true}
    inWorkspace
    onManagementMissing={tab === "merchant" ? checkManagement : undefined}
    onVerifyOwnerSession={tab === "merchant" ? () => {
      if (!managedEntry) navigate(ownedListingManageUrl(selected.id), { replace: true });
      onVerifySession();
    } : undefined}
    ownReviewRead={user.own_review_read_available === true}
    readOnly={reviewMode && Boolean(selectedExampleTitle)}
  />;
  return (
    <div className="space-y-5">
      <nav className="flex flex-wrap gap-2" aria-label="Espace QMAPS">
        {(
          [
            ["catalogue", "Découvrir"],
            ["saved", "Favoris"],
            ["merchant", "Mon commerce"],
          ] as const
        ).map(([value, text]) => (
          <Button
            key={value}
            variant={tab === value ? "default" : "outline"}
            aria-pressed={tab === value}
            onClick={() => go(value)}
          >
            {text}
          </Button>
        ))}
      </nav>
      {!merchantSessionRefusal && !selectedGrantRemoved && note && <p role="status">{note}</p>}
      {merchantSessionRefusal ? (
        <div className="space-y-2">
          <p role="alert">{merchantSessionRefusal.message}</p>
          <Button type="button" variant="outline" onClick={() => {
            // A tab selected inside the workspace otherwise resets to the URL's tab after sign-in.
            if (initialTab !== "merchant") navigate(ownedMerchantUrl, { replace: true });
            onVerifySession();
          }}>Vérifier ma connexion</Button>
        </div>
      ) : selectedGrantRemoved ? (
        <section className="space-y-2">
          <p role="alert">Cette fiche ne fait plus partie des commerces que vous pouvez gérer.</p>
          <Button type="button" variant="outline" onClick={() => {
            setNote("");
            returnToListings();
          }}>Retour aux fiches</Button>
        </section>
      ) : selected ? (
        <section className="space-y-4">
          <button
            className="inline-flex items-center gap-1 text-sm underline"
            onClick={returnToListings}
          >
            <ArrowLeft size={16} />
            Retour aux fiches
          </button>
          <h2 className="text-2xl font-bold">{selectedExampleTitle || selected.name}</h2>
          {selectedExampleTitle && <p className="text-sm text-muted-foreground">Fiche d’exemple</p>}
          <p>{[selected.city, selected.address].filter(Boolean).join(" · ")}</p>
          {selected.description && <p>{selected.description}</p>}
          {followClaimFor === selected.id && !selectedExampleTitle &&
            <OwnedClaimStatusLink userId={user.id} placeId={selected.id} onVerifySession={onVerifySession} />}
          {tab === "merchant" && !selectedExampleTitle &&
            <OwnedPublicListingLink place={selected.id} viewer={user.id} />}
          {managedPlace && !selectedExampleTitle && nativePlaceId(managedPlace.id) === managedPlace.id &&
            <Button asChild variant="outline">
              <Link to={ownedListingReviewManagementUrl(managedPlace.id)}>Gérer les avis</Link>
            </Button>}
          {tab === "merchant" && list.isRefetchError && (!managedEntry || catalogueCheck) && (
            <div className="space-y-2 rounded-md border p-3">
              <p role="alert">
                {catalogueCheck === "waitlistRefused" && "La modification de la liste d’attente a été refusée. "}
                {catalogueCheck === "waitlistUnconfirmed" && "Le réglage de la liste d’attente reste à confirmer. "}
                Impossible de vérifier vos droits de gestion.
              </p>
              <Button type="button" variant="outline" disabled={list.isFetching} onClick={() => void checkManagement()}>
                Revérifier mes droits
              </Button>
            </div>
          )}
          {waitlistQueueAvailable && !selectedExampleTitle &&
            managedPlace?.waitlist_settings_available === true &&
            <OwnedWaitlistSettings key={`waitlist-settings:${user.id}:${selected.id}`} place={selected.id} viewer={user.id}
              checkManagement={checkWaitlistManagement} />}
          {waitlistQueueAvailable && !selectedExampleTitle &&
            <OwnedWaitlistQueue place={selected.id} viewer={user.id} onManagementMissing={checkSectionManagement} />}
          {tab === "merchant" && !selectedExampleTitle && (
            <OwnedPlaceProfile
              key={`${user.id}:${selected.id}`}
              place={selected.id}
              viewer={user.id}
              showSubscription={managedPlace?.id === selected.id}
              onProfileVerified={updateSelectedProfile}
              onProfileMissing={checkManagement}
              onSave={profile => {
                updateSelectedProfile(profile);
                void list.refetch();
              }}
            />
          )}
          {tab === "merchant" && !selectedExampleTitle && (
            <OwnedPlaceHistory
              key={`history:${user.id}:${selected.id}`}
              place={selected.id}
              viewer={user.id}
              onManagementMissing={checkManagement}
            />
          )}
          {!selectedExampleTitle && managedPlace?.owner_operating_status_available === true &&
            <OwnedOperatingStatus key={`operating:${user.id}:${managedPlace.id}`} place={managedPlace.id}
              viewer={user.id} disabled={list.isFetching} onManagementMissing={checkManagement} />}
          {!selectedExampleTitle && managedPlace?.owner_storefront_action_available === true &&
            <OwnedStorefrontAction key={`storefront:${user.id}:${managedPlace.id}`} place={managedPlace.id}
              viewer={user.id} disabled={list.isFetching} onManagementMissing={checkSectionManagement} />}
          {!selectedExampleTitle && managedPlace?.owner_menu_draft_available === true &&
            <OwnedMenuDraft place={managedPlace.id} viewer={user.id} disabled={list.isFetching} />}
          {!selectedExampleTitle && managedPlace?.owner_menu_availability_available === true &&
            <OwnedMenuAvailability key={`menu-availability:${user.id}:${managedPlace.id}`} place={managedPlace.id}
              viewer={user.id} disabled={list.isFetching} canEditDraft={managedPlace.owner_menu_draft_edit_available === true}
              onManagementMissing={checkSectionManagement} />}
          {tab === "merchant" && !selectedExampleTitle && (
            <OwnedPlaceContact
              key={`contact:${user.id}:${selected.id}`}
              place={selected.id}
              viewer={user.id}
              onContactMissing={checkManagement}
            />
          )}
          {tab === "merchant" && !selectedExampleTitle && (
            <OwnedPlaceAddress
              key={`address:${user.id}:${selected.id}`}
              place={selected.id}
              viewer={user.id}
              onAddressVerified={updateSelectedAddress}
              onAddressMissing={checkManagement}
              onSave={updateSelectedAddress}
            />
          )}
          {tab === "merchant" && !selectedExampleTitle && (
            <OwnedPlaceCategories
              key={`categories:${user.id}:${selected.id}`}
              place={selected.id}
              viewer={user.id}
              onManagementMissing={checkManagement}
            />
          )}
          {tab === "merchant" && !selectedExampleTitle && (
            <OwnedPlaceHours
              key={`hours:${user.id}:${selected.id}`}
              place={selected.id}
              viewer={user.id}
              onHoursMissing={checkManagement}
            />
          )}
          {tab === "merchant" && !selectedExampleTitle && (
            <OwnedPlaceAmenities
              key={`amenities:${user.id}:${selected.id}`}
              place={selected.id}
              viewer={user.id}
              onManagementMissing={checkManagement}
            />
          )}
          {tab === "merchant" && !selectedExampleTitle && (
            <OwnedPlaceAttributes
              key={`attributes:${user.id}:${selected.id}`}
              place={selected.id}
              viewer={user.id}
              onManagementMissing={checkManagement}
            />
          )}
          {tab === "merchant" && !selectedExampleTitle && (
            <OwnedPlaceSpecialHours
              key={`special-hours:${user.id}:${selected.id}`}
              place={selected.id}
              viewer={user.id}
              onSpecialHoursMissing={checkManagement}
            />
          )}
          {reviewMode && reviews}
          <OwnedGallery
            key={"photos-" + selected.id}
            place={selected.id}
            viewer={user.id}
            readOnly={Boolean(selectedExampleTitle)}
          />
          {!reviewMode && reviews}
          {tab !== "merchant" && (
            <Button
              variant="outline"
              disabled={bookmarkPending}
              onClick={() => void changeBookmark(selected)}
            >
              <Bookmark size={16} />
              {unconfirmedBookmarks.has(selected.id) ? "Vérifier le favori"
                : tab === "saved" ? "Retirer des favoris" : "Enregistrer la fiche"}
            </Button>
          )}
          {tab !== "merchant" && !selectedExampleTitle &&
            <OwnedWaitlistAvailability place={selected.id} viewer={user.id}
              cancellationAvailable={user.own_waitlist_cancellation_available === true}
              currentAvailable={user.own_waitlist_current_available === true} />}
          {tab === "merchant" && draftKey && (
            <form
              key={draftKey}
              className="space-y-3"
              aria-busy={busy}
              onSubmit={event => {
                event.preventDefault();
                void publishPost(draftKey, selected.id, event.currentTarget);
              }}
            >
              <h3 className="font-semibold">Nouvelle actualité</h3>
              {postFeedback && <p role={postFeedback.failed ? "alert" : "status"}>{postFeedback.text}</p>}
              {holdPublication && postAttempt && <div className="space-y-2 rounded border p-3">
                <p>{requiresPostSession ? "L’envoi initial n’est pas confirmé. Vérifiez le même compte avant de consulter son reçu."
                  : mode === "matching"
                  ? "Une actualité identique est visible. Cela ne confirme pas cet envoi. Ne la republiez pas par erreur."
                  : "L’envoi n’est pas confirmé. Consultez les actualités avant de reprendre ce brouillon."}</p>
                <Button type="button" variant="outline" disabled={busy} onClick={event => {
                  const form = event.currentTarget.form;
                  if (!form || postSubmission.current) return;
                  if (mode === "matching") {
                    clearPostAttempt(draftKey, postAttempt);
                    removeExactDraft(draftKey, postAttempt);
                    if (formMatchesPost(form, postAttempt)) clearPostForm(form);
                    setPostFeedback(draftKey, null);
                  } else if (mode === "checked") {
                    setPostReview({ requestId: postAttempt.requestId, mode: "resumed", restoredSession: matchingReview?.restoredSession });
                  } else void verifyPendingPost(draftKey, selected.id, postAttempt, form);
                }}>{requiresPostSession ? "Vérifier ma connexion" : mode === "matching" ? "Préparer une autre actualité"
                  : mode === "checked" ? "Reprendre le brouillon" : "Vérifier les actualités"}</Button>
              </div>}
              {!requiresPostSession && <>
                <p className="text-sm text-muted-foreground">Un brouillon reste dans cet onglet. Il n’est ni publié ni synchronisé.</p>
                <Label htmlFor="post-title">Titre</Label>
                <Input id="post-title" name="title" required disabled={busy} defaultValue={editorDraft?.title} />
                <Label htmlFor="post-body">Texte</Label>
                <textarea
                  id="post-body"
                  name="body"
                  className="w-full rounded-md border p-2"
                  rows={3}
                  disabled={busy}
                  required
                  defaultValue={editorDraft?.body}
                />
                <div className="flex flex-wrap gap-2">
                  <Button type="submit" disabled={busy || holdPublication}>Publier</Button>
                  <Button type="button" variant="outline" disabled={busy} onClick={event => {
                    if (postSubmission.current || !event.currentTarget.form) return;
                    const data = new FormData(event.currentTarget.form);
                    const title = String(data.get("title") ?? "");
                    const body = String(data.get("body") ?? "");
                    if ((!title.trim() && !body.trim()) || postTextLength(title) > postTitleLimit || postTextLength(body) > postBodyLimit) {
                      setNote("Ajoutez un titre ou du texte de longueur valide avant d’enregistrer le brouillon.");
                      return;
                    }
                    try {
                      sessionStorage.setItem(draftKey, JSON.stringify({ title, body, revision: crypto.randomUUID() }));
                      setPostFeedback(draftKey, null);
                      setNote("Brouillon enregistré dans cet onglet.");
                    } catch { setNote("Impossible d’enregistrer le brouillon dans cet onglet. Votre saisie est conservée."); }
                  }}>Enregistrer le brouillon</Button>
                  {storedDraft && <Button type="button" variant="ghost" disabled={busy} onClick={event => {
                    if (postSubmission.current || !event.currentTarget.form) return;
                    try {
                      sessionStorage.removeItem(draftKey);
                      clearPostForm(event.currentTarget.form);
                      setPostFeedback(draftKey, null);
                      setNote("Brouillon supprimé de cet onglet.");
                    } catch { setNote("Impossible de supprimer le brouillon de cet onglet."); }
                  }}>Effacer le brouillon</Button>}
                </div>
              </>}
            </form>
          )}
          {tab === "merchant" && <h3 className="font-semibold">Actualités publiées</h3>}
          {tab === "merchant" && posts.isPending ? <p>Chargement des actualités…</p>
            : tab === "merchant" && posts.isError ? <div className="space-y-2">
              <p role="alert">Impossible de charger les actualités publiées.</p>
              <Button type="button" variant="outline" disabled={posts.isFetching} onClick={() => void posts.refetch()}>
                Réessayer de charger les actualités
              </Button>
            </div> : tab === "merchant" && posts.data?.length === 0 ? <p>Aucune actualité publiée.</p> : null}
          {tab === "merchant" ? <OwnedMerchantPosts key={"posts:" + selected.id} viewer={user.id} place={selected.id}
            available={!!managedPlace && !selectedExampleTitle && managedPlace.owner_post_withdrawal_available === true}
            editAvailable={!!managedPlace && !selectedExampleTitle && managedPlace.owner_post_edit_available === true}
            posts={posts.isSuccess ? posts.data : []} refreshing={posts.isFetching || list.isFetching}
            onManagementMissing={checkSectionManagement} onVerifySession={onVerifySession} onWithdrawn={id => {
              const queryKey = postListKey(selected.id);
              void cache.cancelQueries({ queryKey, exact: true }).then(() => {
                cache.setQueryData<PublishedPost[]>(queryKey, rows => rows?.filter(row => row.id !== id));
                void cache.invalidateQueries({ queryKey, exact: true });
              });
            }} onEdited={(id, fields) => {
              const queryKey = postListKey(selected.id);
              void cache.cancelQueries({ queryKey, exact: true }).then(() => {
                cache.setQueryData<PublishedPost[]>(queryKey, rows => rows?.map(row => row.id === id ? { ...row, ...fields } : row));
              });
            }} /> : posts.data?.map((p) => (
            <Card key={p.id} className="p-4">
              <h3 className="font-bold">{p.title}</h3>
              <p>{p.body}</p>
            </Card>
          ))}
        </section>
      ) : (
        <>
          {reviewMode && <p>Choisissez une fiche de l’annuaire pour écrire votre avis.</p>}
          {tab === "catalogue" && (
            <form
              className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]"
              onSubmit={(e) => {
                e.preventDefault();
                setSearch({ q: term.trim(), city: city.trim() });
              }}
            >
              <Input
                aria-label="Rechercher un commerce"
                placeholder="Nom du commerce"
                value={term}
                onChange={(e) => setTerm(e.target.value)}
              />
              <Input
                aria-label="Ville"
                placeholder="Ville"
                autoComplete="address-level2"
                value={city}
                onChange={(e) => setCity(e.target.value)}
              />
              <Button>Rechercher</Button>
            </form>
          )}
          {tab === "merchant" && <OwnedPlaceCreation key={user.id} account={user.id} disabled={busy}
            refresh={async () => (await list.refetch()).isSuccess}
            onCreated={id => { setCreationReceipt(id); void list.refetch(); }} />}
          {tab === "merchant" && creationReceipt && <Button asChild variant="outline">
            <Link to={ownedListingManageUrl(creationReceipt)}>Gérer la fiche créée</Link>
          </Button>}
          {list.isPending ? (
            <p>Chargement…</p>
          ) : list.isError ? (
            <p role="alert">{list.error.message}</p>
          ) : places.length === 0 ? (
            <p>Aucune fiche dans cette liste.</p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {places.map((p) => {
                const exampleTitle = exampleListingTitle(p);
                const card = (
                  <button
                    className="w-full rounded-lg border bg-card p-4 text-left hover:border-primary focus-visible:ring-2"
                    key={p.id}
                    onClick={() => {
                      selectionRevision.current++;
                      setSelected(p);
                      setNote("");
                      visitCataloguePlace(p);
                    }}
                  >
                    <span className="block font-semibold">{exampleTitle ?? p.name}</span>
                    <span className="text-sm text-muted-foreground">
                      {p.city}{exampleTitle ? " · Fiche d’exemple" : ""}
                    </span>
                  </button>
                );
                return tab === "merchant" && list.isFetchedAfterMount && !exampleTitle && nativePlaceId(p.id) === p.id
                  ? <div key={p.id} className="space-y-2">
                      {card}
                      <Button asChild variant="outline" size="sm">
                        <Link to={ownedListingReviewManagementUrl(p.id)}>Gérer les avis</Link>
                      </Button>
                    </div>
                  : card;
              })}
            </div>
          )}
          {tab !== "merchant" && list.isError && (
            <Button type="button" variant="outline" disabled={list.isFetching} onClick={() => void list.refetch()}>
              {tab === "saved" ? "Recharger les favoris" : "Recharger les fiches"}
            </Button>
          )}
          {tab === "merchant" && list.isError && (
            <Button type="button" variant="outline" disabled={busy || list.isFetching} onClick={() => void list.refetch()}>
              Réessayer de charger mes commerces
            </Button>
          )}
        </>
      )}
    </div>
  );
}
function LinkedMarketplace({ user, placeId, reviewEntry, claimEntry, photoEntry, waitlistEntry, claimFollowup, claimHistory, onVerifySession }: {
  user: QmapsUser; placeId: string; reviewEntry: boolean; claimEntry: boolean; photoEntry: boolean; waitlistEntry: boolean;
  claimFollowup: boolean; claimHistory: boolean; onVerifySession: () => void;
}) {
  const [checkingEligibility, setCheckingEligibility] = useState(false);
  const place = useQuery({
    queryKey: ["qmaps-linked-place", user.id, placeId],
    queryFn: ({ signal }) => {
      const account = claimEntry ? "?" + new URLSearchParams({ account: user.id }) : "";
      return ownedApiWithDeadline<QmapsPlace>("places/" + placeId + account, signal);
    },
    networkMode: "always",
    refetchOnMount: claimEntry ? "always" : true,
    retry: false,
  });
  const refreshUnavailable = async () => {
    const latest = await place.refetch({ cancelRefetch: false });
    return latest.isSuccess ? latest.data?.operating_status === null :
      latest.error instanceof QmapsRequestError && latest.error.status === 404;
  };
  // A listing can leave the directory between the catalogue and the claim.
  // Wait on entry only so background refreshes do not unmount an active draft.
  if (place.isPending || (claimEntry && !place.isFetchedAfterMount)) return <p>Chargement de la fiche…</p>;
  if (place.isError) {
    const expiredSession = claimEntry && merchantCatalogueSessionRefused(place.error);
    const unavailable = <div role="alert" className="space-y-2">
      <p>{place.error.message}</p>
      {expiredSession
        ? <Button variant="outline" onClick={onVerifySession}>Vérifier ma connexion</Button>
        : <Button variant="outline" disabled={place.isFetching} onClick={() => void place.refetch()}>Réessayer</Button>}{" "}
      <Link className="underline" to="/compte">Retour au catalogue</Link>
    </div>;
    if (claimHistory && !(placeId in exampleListings) && place.error instanceof QmapsRequestError && place.error.status === 404) {
      return <OwnedUnavailableClaimHistory userId={user.id} placeId={placeId} unavailable={unavailable}
        refreshListing={refreshUnavailable} checkingListing={place.isFetching}
        onVerifySession={onVerifySession} />;
    }
    // A temporary listing failure must not discard a refusal or a pending withdrawal option.
    if (!checkingEligibility || !place.isRefetchError || !temporaryCatalogueFailure(place.error)) return unavailable;
  }
  if (waitlistEntry) {
    const listing = place.data;
    const exact = listing && nativePlaceId(listing.id) === placeId && typeof listing.name === "string";
    const example = exact && exampleListingTitle(listing);
    return <section className="space-y-4" aria-labelledby="waitlist-entry-title">
      <h2 id="waitlist-entry-title" className="text-2xl font-bold">Liste d’attente du commerce</h2>
      {!exact ? <p role="alert">Impossible de vérifier la fiche de la liste d’attente.</p> : (
        <>
          <p className="font-medium">{example || listing.name}</p>
          {example ? <p>Une fiche d’exemple n’accepte pas de demandes.</p> : (
            <OwnedWaitlistAvailability key={`${user.id}:${placeId}`} place={placeId} viewer={user.id} showDisabled
              cancellationAvailable={user.own_waitlist_cancellation_available === true}
              currentAvailable={user.own_waitlist_current_available === true} />
          )}
        </>
      )}
      <Link className="underline" to={ownedListingUrl(placeId)}>Retour à la fiche</Link>
    </section>;
  }
  if (claimEntry) {
    const listing = place.data;
    if (!listing || nativePlaceId(listing.id) !== placeId || typeof listing.name !== "string" || !listing.name.trim())
      return <div className="space-y-2">
        <p role="alert">Impossible de vérifier la fiche à revendiquer.</p>
        <Button variant="outline" disabled={place.isFetching} onClick={() => void place.refetch()}>Réessayer</Button>{" "}
        <ClaimListingReturn placeId={placeId} />
      </div>;
    if (exampleListingTitle(listing)) return (
      <section className="space-y-2">
        <p>Une fiche d’exemple ne peut pas faire l’objet d’une demande de gestion.</p>
        <ClaimListingReturn placeId={placeId} />
      </section>
    );
    // The canonical URL can resolve an active row outside the directory.
    // Only explicit null means unlisted. Older APIs omit this field.
    if (listing.operating_status === null) {
      const unavailable = <div className="space-y-2">
        <p>Cette fiche n’est pas accessible dans l’annuaire.</p>
        <Link className="underline" to="/compte">Retour au catalogue</Link>
      </div>;
      return claimHistory
        ? <OwnedUnavailableClaimHistory userId={user.id} placeId={placeId} unavailable={unavailable}
          refreshListing={refreshUnavailable} checkingListing={place.isFetching} onVerifySession={onVerifySession} />
        : unavailable;
    }
    return <OwnedClaim key={user.id + placeId} userId={user.id} place={{ ...listing, id: placeId }} onVerifySession={onVerifySession}
      recheckListing={async status => {
        setCheckingEligibility(status === "rejected" || status === "pending" || status === "none");
        const latest = await place.refetch();
        if (!temporaryCatalogueFailure(latest.error)) setCheckingEligibility(false);
        return latest.isSuccess && latest.data?.id === placeId && latest.data.operating_status !== null ? latest.data : null;
      }} />;
  }
  if (photoEntry) {
    const listing = place.data;
    const confirmed = listing && nativePlaceId(listing.id) === placeId &&
      typeof listing.name === "string" && listing.name.trim();
    return (
      <section className="space-y-4" aria-labelledby="photo-entry-title">
        <h2 id="photo-entry-title" className="text-2xl font-bold">Ajouter une photo à cette fiche</h2>
        {!confirmed ? <div className="space-y-2">
          <p role="alert">Impossible de vérifier la fiche pour l’ajout d’une photo.</p>
          <Button type="button" variant="outline" disabled={place.isFetching} onClick={() => void place.refetch()}>Réessayer</Button>
        </div> : exampleListingTitle(listing) ? (
          <p>Aucune photo ne peut être déposée depuis une fiche d’exemple.</p>
        ) : (
          <>
            <p className="font-medium">{listing.name}</p>
            <OwnedGallery key={user.id + ":" + placeId} place={placeId} viewer={user.id} />
          </>
        )}
        <Link className="underline" to={ownedListingUrl(placeId)}>Retour à la fiche</Link>
      </section>
    );
  }
  if (reviewEntry) {
    const listing = place.data;
    if (!listing || nativePlaceId(listing.id) !== placeId || typeof listing.name !== "string" || !listing.name.trim())
      return <div className="space-y-2">
        <p role="alert">Impossible de vérifier la fiche pour cet avis.</p>
        <Button type="button" variant="outline" disabled={place.isFetching} onClick={() => void place.refetch()}>Réessayer</Button>{" "}
        <Link className="underline" to={ownedListingUrl(placeId)}>Retour à la fiche</Link>
      </div>;
    return <Marketplace user={user} initialPlace={{ ...listing, id: placeId }} reviewEntry onVerifySession={onVerifySession} />;
  }
  return <Marketplace user={user} initialPlace={place.data} onVerifySession={onVerifySession}
    followClaimFor={claimFollowup && place.data?.id === placeId ? placeId : undefined} />;
}

const temporaryCatalogueFailure = (error: unknown) => error instanceof TypeError ||
  (error instanceof QmapsRequestError && (error.status === 408 || error.status >= 500));

function ManagedMarketplace({ user, placeId, reviewsOnly = false, onVerifySession }: {
  user: QmapsUser;
  placeId: string;
  reviewsOnly?: boolean;
  onVerifySession: () => void;
}) {
  // A claim result or a URL is not current ownership. Only the private
  // merchant catalogue can select the listing for this account.
  const places = useQuery({ ...merchantPlaceQuery(user.id), refetchOnMount: "always" });
  // Only an editor already open for this account and place may keep its
  // draft during a temporary outage. Never open a direct link from cache.
  const [checkingProfile, setCheckingProfile] = useState(false);
  const refreshPlaces = places.refetch;
  const checkProfile = useCallback(async () => {
    setCheckingProfile(true);
    const latest = await refreshPlaces();
    if (!temporaryCatalogueFailure(latest.error)) setCheckingProfile(false);
    return latest.isSuccess && latest.data.some(item => item.id === placeId);
  }, [placeId, refreshPlaces]);
  const keepDraft = checkingProfile && places.isRefetchError && temporaryCatalogueFailure(places.error);
  if (places.isPending || !places.isFetchedAfterMount)
    return <p>Vérification de la gestion de cette fiche…</p>;
  if (places.isError && !keepDraft) {
    const { error } = places;
    // Repeating the same account-bound read cannot recover a changed session.
    const needsSession = merchantCatalogueSessionRefused(error);
    return <div role="alert" className="space-y-2">
      <p>{error.message}</p>
      {needsSession
        ? <Button variant="outline" onClick={onVerifySession}>Vérifier ma connexion</Button>
        : <Button variant="outline" disabled={places.isFetching} onClick={() => void places.refetch()}>Réessayer</Button>}
    </div>;
  }
  const place = places.data.find(item => item.id === placeId);
  if (!place || exampleListingTitle(place)) return <div className="space-y-2">
    <p role="alert">Cette fiche ne fait pas partie des commerces que vous pouvez gérer.</p>
    <Link className="underline" to={ownedMerchantUrl}>Voir mes commerces</Link>
  </div>;
  if (reviewsOnly) return (
    <section className="space-y-4" aria-labelledby="managed-reviews-title">
      <h2 id="managed-reviews-title" className="text-2xl font-bold">Gérer les avis</h2>
      <p className="font-medium">{place.name}</p>
      <nav aria-label="Gestion de cette fiche" className="flex flex-wrap gap-3">
        <Link className="underline" to={ownedListingManageUrl(placeId)}>Gérer la fiche</Link>
        <Link className="underline" to={ownedMerchantUrl}>Voir mes commerces</Link>
      </nav>
      <PublicationTerms key={user.id} userId={user.id} />
      <OwnedReviews key={`${user.id}:${placeId}`} place={placeId} owner viewer={user.id}
        ownerPaging={place.owner_review_paging_available === true} inWorkspace onVerifyOwnerSession={onVerifySession} />
    </section>
  );
  return <Marketplace user={user} initialTab="merchant" initialPlace={place} managedEntry onVerifySession={onVerifySession}
    onProfileMissing={checkProfile} />;
}

function verifiedBrowserAccount(current: QmapsUser): QmapsUser {
  if (!current || typeof current.id !== "string" || !current.id ||
      typeof current.handle !== "string" || !Array.isArray(current.roles) ||
      current.roles.some(role => typeof role !== "string")) {
    throw new Error("Impossible de vérifier la session.");
  }
  return current;
}

async function readBrowserAccount(signal?: AbortSignal): Promise<QmapsUser> {
  return verifiedBrowserAccount(await withOwnedRequestDeadline(signal,
    bounded => ownedApi<QmapsUser>("me", "GET", undefined, bounded),
  ));
}

export default function OwnedWorkspace() {
  const cache = useQueryClient();
  const { pathname, search } = useLocation();
  const params = new URLSearchParams(search);
  const placeId = nativePlaceId(params.get("fiche"));
  const merchantReviewsEntry = isMerchantReviewsPath(pathname);
  const merchantEntry = pathname === ownedAccountUrl && !placeId && wantsOwnedMerchantTab(params);
  const favoritesEntry = pathname === ownedAccountUrl && !placeId && wantsOwnedFavoritesTab(params);
  const claimHistoryEntry = pathname === ownedAccountUrl && wantsOwnedClaimHistory(params);
  const reviewHistoryEntry = pathname === ownedAccountUrl && wantsOwnedReviewHistory(params);
  const conversationsEntry = pathname === ownedAccountUrl && wantsOwnedConversations(params);
  const threadParams = params.getAll("fil");
  const threadId = threadParams.length > 1 ? "" : threadParams[0]?.toLowerCase() ?? null;
  const publisherBlocksEntry = pathname === ownedAccountUrl && wantsOwnedPublisherBlocks(params);
  const reviewManagementEntry = pathname === ownedAccountUrl && Boolean(placeId) && wantsOwnedListingReviewManagement(params);
  const managementEntry = reviewManagementEntry || (pathname === ownedAccountUrl && Boolean(placeId) &&
    params.getAll("fiche").length === 1 && wantsOwnedListingManagement(params));
  const claimFollowup = pathname === ownedAccountUrl && params.getAll("fiche").length === 1 &&
    !params.has("mode") && !params.has("onglet");
  const claimEntry = pathname === ownedAccountUrl && Boolean(placeId) && wantsOwnedClaim(params);
  const claimHistory = claimEntry && params.getAll("fiche").length === 1;
  const photoEntry = pathname === ownedAccountUrl && Boolean(placeId) && wantsOwnedPhoto(params);
  const waitlistEntry = pathname === ownedAccountUrl && Boolean(placeId) && wantsOwnedWaitlist(params);
  const reviewEntry = pathname === ownedAccountUrl && !claimEntry && !managementEntry && wantsOwnedReview(params);
  const loginEntryMode = pathname === ownedAccountUrl && !placeId && !merchantEntry && !favoritesEntry && !reviewEntry && wantsOwnedSignup(params)
    ? "register" : "login";
  const initialTab = favoritesEntry ? "saved" : merchantEntry ? "merchant" : "catalogue";
  const consolePage = pathname === "/console";
  const closurePage = pathname === "/compte/fermeture";
  const [user, setUser] = useState<QmapsUser | null>(null),
    [ready, setReady] = useState(false),
    [error, setError] = useState("");
  const [claimDraftOwner, setClaimDraftOwner] = useState<string | null>(null);
  const [recoveryEntry, setRecoveryEntry] = useState<typeof loginEntryMode | null>(null);
  const logoutInFlight = useRef(false);
  const refreshRequest = useRef<AbortController | null>(null);
  const holdingRecovery = recoveryEntry === loginEntryMode;
  // Back/Forward may deliberately switch the login entry and remount its form.
  useEffect(() => { setRecoveryEntry(null); }, [loginEntryMode]);
  const setBrowserAccount = useCallback((current: QmapsUser) => {
    cache.setQueryData(["qmaps-bookmark-account"], current.id);
    setClaimDraftOwner(current.id);
    setUser(current);
  }, [cache]);
  const clearBrowserAccount = (accountId: string) => {
    cache.setQueryData(["qmaps-bookmark-account"], null);
    cache.removeQueries({ queryKey: ["qmaps-public-bookmarks"] });
    cache.removeQueries({ queryKey: ["qmaps-owned-places", accountId] });
    cache.removeQueries({ queryKey: directoryPreferenceKey });
    cache.removeQueries({ queryKey: directoryCandidateKey });
    setClaimDraftOwner(null);
    setUser(null);
  };
  const refresh = useCallback(async () => {
    refreshRequest.current?.abort();
    const request = new AbortController();
    refreshRequest.current = request;
    setReady(false);
    setError("");
    try {
      const current = await readBrowserAccount(request.signal);
      if (!request.signal.aborted) setBrowserAccount(current);
    } catch (e) {
      if (request.signal.aborted) return;
      setUser(null);
      if (e instanceof QmapsRequestError && e.status === 401) cache.setQueryData(["qmaps-bookmark-account"], null);
      if (!(e instanceof QmapsRequestError && e.status === 401))
        setError(e instanceof Error ? e.message : "Service indisponible");
    } finally {
      if (refreshRequest.current === request) {
        refreshRequest.current = null;
        if (!request.signal.aborted) setReady(true);
      }
    }
  }, [cache, setBrowserAccount]);
  useEffect(() => {
    void refresh();
    return () => refreshRequest.current?.abort();
  }, [refresh]);
  async function verifyConsoleSession(expectedAccount: string, signal: AbortSignal) {
    // Unlike refreshing the workspace, this read leaves sibling console
    // panels mounted so the same administrator keeps their local receipts.
    try {
      const current = await readBrowserAccount(signal);
      if (signal.aborted || logoutInFlight.current) return false;
      setBrowserAccount(current);
      return current.id === expectedAccount && current.roles.includes("admin");
    } catch (e) {
      if (signal.aborted || logoutInFlight.current) return false;
      if (!(e instanceof QmapsRequestError && e.status === 401)) throw e;
      cache.setQueryData(["qmaps-bookmark-account"], null);
      setUser(null);
      return false;
    }
  }
  async function signOut() {
    if (!user || !ready || logoutInFlight.current) return;
    const signedInAccount = user.id;
    logoutInFlight.current = true;
    setReady(false);
    setError("");
    try {
      // A 204 has no body. An unrelated success response is not a receipt.
      await withOwnedRequestDeadline(undefined,
        signal => ownedApi("accounts/logout", "POST", undefined, signal, 204),
      );
      clearBrowserAccount(signedInAccount);
    } catch {
      // The cookie may already be gone. Do not replay the POST or keep
      // displaying the previous account while its session is uncertain.
      clearBrowserAccount(signedInAccount);
      try {
        const current = await readBrowserAccount();
        setBrowserAccount(current);
        if (current.id === signedInAccount) {
          setError("Déconnexion non confirmée. La session est encore active.");
        }
      } catch (e) {
        if (!(e instanceof QmapsRequestError && e.status === 401 &&
            ["Connexion requise", "Session invalide", "Session expirée"].includes(e.message))) {
          setError("Déconnexion non confirmée. Impossible de vérifier la session.");
        }
      }
    } finally {
      logoutInFlight.current = false;
      setReady(true);
    }
  }
  return (
    <main className="min-h-screen bg-background">
      <header className="bg-primary text-primary-foreground">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-4 px-5 py-4">
          {holdingRecovery ? (
            // Internal navigation can unmount the only copy of the recovery receipt.
            <span className="font-heading text-xl font-bold">QMAPS</span>
          ) : (
            <>
              <Link to="/" className="font-heading text-xl font-bold">
                QMAPS
              </Link>
              <nav className="flex gap-3 text-sm">
                {!closurePage && (
                  <Link className="underline" to="/compte/fermeture">
                    Fermeture du compte
                  </Link>
                )}
                {closurePage && (
                  <Link className="underline" to="/compte">
                    Mon compte
                  </Link>
                )}
                {user?.roles.includes("admin") && (
                  <Link
                    className="underline"
                    to={consolePage ? "/compte" : "/console"}
                  >
                    {consolePage ? "Mon compte" : "Console"}
                  </Link>
                )}
                {user && (
                  <button disabled={!ready} onClick={() => void signOut()}>Se déconnecter</button>
                )}
              </nav>
            </>
          )}
        </div>
      </header>
      <div
        className={
          "mx-auto space-y-6 p-5 sm:p-8 " + (user ? "max-w-4xl" : "max-w-lg")
        }
      >
        <h1 className="font-heading text-3xl font-bold">
          {closurePage
            ? "Supprimer mon compte QMAPS"
            : consolePage
              ? "Console QMAPS"
              : merchantReviewsEntry ? "Avis de mon commerce" : "Mon espace QMAPS"}
        </h1>
        {merchantReviewsEntry && !holdingRecovery && (
          <Link className="inline-block underline" to="/merchant">Retour au tableau de bord Classic</Link>
        )}
        {closurePage && !holdingRecovery && (
          <p>
            Connectez-vous avec l’identifiant de l’application QMAPS pour
            demander la fermeture de votre compte et la suppression de vos
            données personnelles. Vous pouvez annuler votre demande avant sa
            prise en charge.{" "}
            <Link className="underline" to="/account-deletion-policy">
              Données concernées et délais
            </Link>
            .
          </p>
        )}
        {/* Keep the draft in memory while verifying the session. Only an
            exact account can render it, and another account discards it. */}
        <OwnedClaimDraftScope key={claimDraftOwner ?? "anonymous"}>
        <OwnedPostWithdrawalScope>
        <OwnedTransferReceiptScope key={user?.roles.includes("admin") === false ? "anonymous" : claimDraftOwner ?? "anonymous"}>
        <OwnedClaimDecisionScope>
        <OwnedReportReceiptScope>
        {!ready ? (
          <p>Vérification de la session…</p>
        ) : error ? (
          <div role="alert">
            {error}{" "}
            <button className="underline" onClick={() => void refresh()}>
              Réessayer
            </button>
          </div>
        ) : !user ? (
          <>
            {merchantReviewsEntry && <p>Connectez-vous avec votre compte QMAPS pour gérer les avis de vos commerces.</p>}
            {merchantEntry && <p>Connectez-vous ou créez un compte QMAPS pour ajouter votre entreprise à l’annuaire.</p>}
            {favoritesEntry && <p>Connectez-vous à votre compte QMAPS pour retrouver vos favoris de l’annuaire.</p>}
            {managementEntry && <p>Connectez-vous avec le compte QMAPS qui gère cette fiche.</p>}
            {reviewEntry && <p>Connectez-vous ou créez un compte QMAPS pour écrire un avis sur un commerce.</p>}
            {photoEntry && <p>Connectez-vous ou créez un compte QMAPS pour ajouter une photo à cette fiche.</p>}
            {waitlistEntry && <p>Connectez-vous à votre compte QMAPS pour rejoindre la liste d’attente de cette fiche.</p>}
            {claimHistoryEntry && <p>Connectez-vous à votre compte QMAPS pour retrouver vos demandes de gestion.</p>}
            {reviewHistoryEntry && <p>Connectez-vous à votre compte QMAPS pour retrouver vos avis.</p>}
            {conversationsEntry && <p>Connectez-vous à votre compte QMAPS pour retrouver vos conversations.</p>}
            {publisherBlocksEntry && <p>Connectez-vous à votre compte QMAPS pour gérer vos éditeurs bloqués.</p>}
            {claimEntry && <p>Connectez-vous ou créez un compte QMAPS pour demander la gestion de cette fiche.</p>}
            <OwnedLogin
              key={loginEntryMode}
              initialMode={loginEntryMode}
              onRecoveryFlowChange={active => setRecoveryEntry(current =>
                active ? loginEntryMode : current === loginEntryMode ? null : current)}
              onReady={() => void refresh()}
            />
          </>
        ) : merchantReviewsEntry ? (
          <MerchantReviews key={user.id} viewer={user.id} onVerifySession={() => void refresh()} />
        ) : closurePage ? (
          <OwnedClosure key={user.id} userId={user.id} />
        ) : consolePage ? (
          user.roles.includes("admin") ? (
            <Console key={user.id} userId={user.id} onVerifySession={signal => verifyConsoleSession(user.id, signal)} />
          ) : (
            <p role="alert">Accès propriétaire requis.</p>
          )
        ) : (
          <>
            {claimHistoryEntry ? (
              <OwnClaimHistory key={user.id} viewer={user.id} available={user.claim_history_available === true}
                onVerifySession={() => void refresh()} />
            ) : reviewHistoryEntry ? (
              <OwnedReviewHistory key={user.id} viewer={user.id} available={user.own_review_history_available === true} />
            ) : conversationsEntry ? (
              <OwnedConversations key={user.id + ":" + (threadId ?? "list")} viewer={user.id} threadId={threadId}
                available={user.messaging_available === true} />
            ) : publisherBlocksEntry ? (
              <OwnedPublisherBlocks key={user.id} viewer={user.id} available={user.publisher_block_management_available === true}
                onVerifySession={() => void refresh()} />
            ) : (
              <PostFeedbackScope key={user.id}>
                {user.claim_history_available === true && <Link className="inline-block underline" to={ownedClaimHistoryUrl}>
                  Mes demandes de gestion
                </Link>}
                {!placeId && user.own_review_history_available === true &&
                  <Link className="block underline" to={ownedReviewHistoryUrl}>Mes avis</Link>}
                {!placeId && user.messaging_available === true &&
                  <Link className="block underline" to={ownedConversationsUrl}>Mes conversations</Link>}
                {!placeId && user.publisher_block_management_available === true &&
                  <Link className="block underline" to={ownedPublisherBlocksUrl}>Éditeurs bloqués</Link>}
                {!claimEntry && !waitlistEntry && !reviewManagementEntry && <PublicationTerms key={user.id} userId={user.id} />}
                {placeId
                  ? managementEntry
                    ? <ManagedMarketplace key={user.id + ":" + placeId + ":" + reviewManagementEntry}
                      user={user} placeId={placeId} reviewsOnly={reviewManagementEntry}
                      onVerifySession={() => void refresh()} />
                    : <LinkedMarketplace key={user.id + ":" + placeId + ":" + claimEntry} user={user} placeId={placeId} reviewEntry={reviewEntry}
                      claimEntry={claimEntry} photoEntry={photoEntry} waitlistEntry={waitlistEntry}
                      claimFollowup={claimFollowup} claimHistory={claimHistory} onVerifySession={() => void refresh()} />
                  : <Marketplace key={user.id + "-" + initialTab} user={user} initialTab={initialTab} reviewEntry={reviewEntry}
                    onVerifySession={() => void refresh()} />}
              </PostFeedbackScope>
            )}
          </>
        )}
        </OwnedReportReceiptScope>
        </OwnedClaimDecisionScope>
        </OwnedTransferReceiptScope>
        </OwnedPostWithdrawalScope>
        </OwnedClaimDraftScope>
      </div>
    </main>
  );
}
