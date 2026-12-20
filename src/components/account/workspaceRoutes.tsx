import { lazy } from "react";
import { Route } from "react-router-dom";
import { merchantReviewsUrl, ownedAccountUrl } from "@/lib/ownedRoutes";

const OwnedWorkspace = lazy(() => import("@/pages/OwnedWorkspace"));

export const ownedWorkspaceRoutes = <>
  <Route path={ownedAccountUrl} element={<OwnedWorkspace />} />
  <Route path="/compte/fermeture" element={<OwnedWorkspace />} />
  <Route path="/console" element={<OwnedWorkspace />} />
  <Route path={merchantReviewsUrl} element={<OwnedWorkspace />} />
</>;
