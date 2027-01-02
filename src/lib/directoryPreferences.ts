export type DirectoryPreferenceRow = { id?: unknown; dismissed?: unknown; city?: unknown; category_ids?: unknown };

// A dismissed preference must not carry visit details, even in additional fields.
export function isRedactedDismissal(row: DirectoryPreferenceRow) {
  return typeof row?.id === "string" && row.dismissed === true && row.city === null &&
    Array.isArray(row.category_ids) && row.category_ids.length === 0 && Object.keys(row).length === 4;
}

export function hasConfirmedDismissal(rows: DirectoryPreferenceRow[], id: string) {
  // Count all spellings of the same UUID, but require the exact requested ID for a receipt.
  const key = id.toLowerCase();
  const matches = rows.filter(row => typeof row?.id === "string" && row.id.toLowerCase() === key);
  return matches.length === 1 && matches[0].id === id && isRedactedDismissal(matches[0]);
}
