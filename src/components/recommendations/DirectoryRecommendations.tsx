import { useState } from "react";
import { isCancelledError, onlineManager, useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import BusinessCard from "@/components/BusinessCard";
import { Button } from "@/components/ui/button";
import { mapBusinessToCard, type BusinessCardSource } from "@/lib/business";
import { hasConfirmedDismissal } from "@/lib/directoryPreferences";
import { formatRecommendationReasons, type RecommendationReasonCode } from "@/lib/recommendations";
import { currentDirectoryAccount, directoryAccountKey, useDirectoryAccount } from "@/hooks/useDirectoryAccount";
import { directoryPreferenceKey, readDirectoryPreferences } from "@/hooks/useRecommendedBusinesses";
import { useToast } from "@/hooks/use-toast";
import { ownedApi, QmapsRequestError, withOwnedRequestDeadline } from "@/lib/ownedApi";

interface RecommendationItem {
  business: BusinessCardSource;
  reasonCodes?: RecommendationReasonCode[];
}

interface Props {
  title: string;
  subtitle?: string;
  items: RecommendationItem[];
  showReasonChips?: boolean;
  loading?: boolean;
  onRetry?: () => Promise<void>;
}

export default function DirectoryRecommendations({ title, subtitle, items, showReasonChips = true, loading, onRetry }: Props) {
  const account = useDirectoryAccount();
  const cache = useQueryClient();
  const { toast } = useToast();
  const [guestDismissed, setGuestDismissed] = useState<string[]>([]);
  const mutationKey = ["qmaps-recommendation-dismiss", account.data] as const;
  const pending = useIsMutating({ mutationKey, exact: true }) > 0;

  const verifyAccount = async (expectedAccount: string) => {
    if (cache.getQueryData(directoryAccountKey) !== expectedAccount) return false;
    const current = await withOwnedRequestDeadline(undefined, currentDirectoryAccount);
    if (cache.getQueryData(directoryAccountKey) !== expectedAccount) return false;
    if (current === expectedAccount) return true;
    cache.setQueryData(directoryAccountKey, current);
    return false;
  };

  function canSendWithdrawal() {
    if (onlineManager.isOnline()) return true;
    toast({
      title: "Retrait non envoyé",
      description: "Vous êtes hors ligne. Réessayez après la reconnexion.",
      variant: "destructive",
    });
    return false;
  }

  const withdraw = useMutation({
    mutationKey,
    // Never queue a private write if connectivity changes after the click.
    networkMode: "always",
    retry: false,
    mutationFn: async ({ accountId, id }: { accountId: string; id: string }) => {
      if (!canSendWithdrawal() || !await verifyAccount(accountId)) return;
      if (!canSendWithdrawal()) return;
      const key = [...directoryPreferenceKey, accountId] as const;
      try {
        await withOwnedRequestDeadline(undefined, signal => ownedApi(
          "me/directory-preferences/" + encodeURIComponent(id), "PUT", { action: "dismiss", accountId }, signal,
        ));
      } catch (error) {
        // Do not replay a write. If the session changed, start the new account's reads instead.
        if (error instanceof QmapsRequestError && (error.status === 401 || error.status === 409)
            && !await verifyAccount(accountId)) return;
      }
      if (cache.getQueryData(directoryAccountKey) !== accountId) return;
      await cache.cancelQueries({ queryKey: key, exact: true });
      // Focus verification may detach the last observer. Only retry interrupted
      // reads, rechecking the account each time and never replaying the PUT.
      for (let attempt = 0; attempt < 3; attempt++) {
        if (attempt > 0 && !await verifyAccount(accountId)) return;
        const updates = cache.getQueryState(key)?.dataUpdateCount ?? 0;
        try {
          // The PUT may have committed. Start the bounded read even if the browser reports offline.
          const preferences = await cache.fetchQuery({
            networkMode: "always",
            queryKey: key, queryFn: ({ signal }) => readDirectoryPreferences(accountId, signal), staleTime: 0, retry: false,
          });
          // A cancelled GET can resolve with the previous cached rows.
          if ((cache.getQueryState(key)?.dataUpdateCount ?? 0) <= updates) continue;
          if (hasConfirmedDismissal(preferences, id)) return;
          break;
        } catch (error) {
          if (isCancelledError(error)) continue;
          if (error instanceof QmapsRequestError && (error.status === 401 || error.status === 409)
              && !await verifyAccount(accountId)) return;
          throw error;
        }
      }
      throw new Error("Retrait non confirmé");
    },
    onError: (_error, { accountId }) => {
      if (cache.getQueryData(directoryAccountKey) === accountId) toast({
        title: "Retrait non confirmé",
        description: "Vérifiez les recommandations avant de réessayer.",
        variant: "destructive",
      });
    },
  });
  const visible = items.filter(item => account.data || !guestDismissed.includes(item.business.id));
  if (!loading && !onRetry && visible.length === 0) return null;

  function dismiss(id: string) {
    if (!account.isSuccess || cache.isMutating({ mutationKey, exact: true })) return;
    if (!account.data) {
      setGuestDismissed(previous => previous.includes(id) ? previous : [...previous, id]);
      return;
    }
    if (canSendWithdrawal()) withdraw.mutate({ accountId: account.data, id });
  }

  return (
    <section className="space-y-3">
      <div>
        <h2 className="font-heading text-lg font-bold text-foreground">{title}</h2>
        {subtitle && <p className="text-xs text-muted-foreground">{subtitle}</p>}
      </div>
      {loading ? <p role="status" className="text-xs text-muted-foreground py-4">Chargement…</p> :
        onRetry ? <div className="space-y-2">
          <p role="alert" className="text-sm text-muted-foreground">Recommandations temporairement indisponibles.</p>
          <Button type="button" size="sm" variant="outline" onClick={() => void onRetry()}>Réessayer les recommandations</Button>
        </div> : visible.map(item => (
          <div key={item.business.id}>
            <BusinessCard ownedDirectory business={mapBusinessToCard(item.business)} />
            <div className="flex items-center justify-end gap-2 mt-1 px-1">
              {showReasonChips && !!item.reasonCodes?.length && (
                <span className="mr-auto text-[10px] font-medium text-muted-foreground bg-secondary rounded-full px-2 py-0.5">
                  {formatRecommendationReasons(item.reasonCodes)}
                </span>
              )}
              <button type="button" disabled={!account.isSuccess || pending} aria-busy={pending || undefined}
                onClick={() => dismiss(item.business.id)}
                className="flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground p-1">
                <X size={12} />
                Pas intéressé
              </button>
            </div>
          </div>
        ))}
    </section>
  );
}
