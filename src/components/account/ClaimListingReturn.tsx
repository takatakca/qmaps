import { Link, useLocation } from "react-router-dom";
import { ownedClaimReturnState, ownedListingUrl } from "@/lib/ownedRoutes";

export default function ClaimListingReturn({ placeId }: { placeId: string }) {
  const { state } = useLocation();
  return <Link className="inline-block underline" to={ownedListingUrl(placeId)} state={ownedClaimReturnState(state)}>
    Retour à la fiche
  </Link>;
}
