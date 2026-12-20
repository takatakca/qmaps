import DirectoryBusinessCard, { BusinessCardLayout } from "./DirectoryBusinessCard";
import BookmarkButton from "./business/BookmarkButton";
import type { Business } from "@/types";

export default function BusinessCard({ business, ownedDirectory = false }: { business: Business; ownedDirectory?: boolean }) {
  if (ownedDirectory) return <DirectoryBusinessCard business={business} />;
  return <BusinessCardLayout business={business} ownedDirectory={false} renderBookmark={className =>
    <BookmarkButton businessId={business.id} city={business.neighborhood} source="business_card" className={className} />
  } />;
}
