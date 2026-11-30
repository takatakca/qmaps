// One account-scoped prefix for the read-only administration dashboard.
export const ownedAdminQueryKey = (userId: string) => ["qmaps-admin", userId] as const;
