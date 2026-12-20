import { lazy } from "react";
import { Link, Navigate, Route, Routes, useLocation, useParams, useSearchParams } from "react-router-dom";
import { AppFrame, AppRouteBoundary } from "@/components/AppFrame";
import { ownedWorkspaceRoutes } from "@/components/account/workspaceRoutes";
import { isClassicReviewsBookmark, merchantReviewsUrl, ownedAccountUrl, wantsOwnedListing } from "@/lib/ownedRoutes";
import Search, { SearchMapRoute } from "@/pages/Search";

const PublicOwnedListing = lazy(() => import("@/components/business/PublicOwnedListing"));

function IndependentUnavailable() {
  const { pathname, search } = useLocation();
  if (isClassicReviewsBookmark(pathname, search)) return <Navigate to={merchantReviewsUrl} replace />;

  return <main className="mx-auto max-w-lg space-y-4 px-5 py-8">
    <h1 className="font-heading text-3xl font-bold">Page indisponible</h1>
    <p>Cette page requiert le portail Classic.</p>
    <Link className="underline" to={ownedAccountUrl}>Ouvrir Mon espace QMAPS</Link>
  </main>;
}

function IndependentListingRoute() {
  const { id } = useParams();
  const [params] = useSearchParams();
  return id && wantsOwnedListing(params)
    ? <PublicOwnedListing key={id} id={id} />
    : <IndependentUnavailable />;
}

export default function IndependentApp() {
  return <AppFrame>
    <AppRouteBoundary>
      <Routes>
        {ownedWorkspaceRoutes}
        <Route path="/business/:id" element={<IndependentListingRoute />} />
        <Route path="/search" element={<>
          <nav aria-label="QMAPS" className="mx-auto max-w-5xl px-4 pt-4 text-right">
            <Link className="underline" to={ownedAccountUrl}>Mon espace QMAPS</Link>
          </nav>
          <Search showProjectLink={false} />
        </>} />
        <Route path="/map" element={<SearchMapRoute />} />
        <Route path="/" element={<Navigate to="/search" replace />} />
        <Route path="*" element={<IndependentUnavailable />} />
      </Routes>
    </AppRouteBoundary>
  </AppFrame>;
}
