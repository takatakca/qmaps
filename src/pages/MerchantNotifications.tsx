import { useRef, useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { Bell, CheckCheck } from "lucide-react";
import MerchantPageHeader from "@/components/merchant/layout/MerchantPageHeader";
import MerchantBottomNav from "@/components/MerchantBottomNav";
import { Button } from "@/components/ui/button";
import { useOwnedAccount } from "@/hooks/useOwnedAccount";
import OwnedMessagingLogin from "@/components/account/OwnedMessagingLogin";
import { useNotifications } from "@/hooks/useNotifications";
import { formatRelativeTime } from "@/lib/social";

const merchantDestinations = new Set([
  "/merchant",
  "/merchant?tab=reviews",
  "/merchant/messages",
  "/merchant/leads",
  "/merchant/optimization",
  "/merchant/sponsored",
  "/merchant/billing",
  "/merchant/marketplace",
]);

const MerchantNotificationInbox = () => {
  const { notifications, loading, error, refresh, markAsRead, markAllRead } = useNotifications();
  const [busy, setBusy] = useState(false);
  const [writeFailed, setWriteFailed] = useState(false);
  const inFlight = useRef(false);
  const unreadCount = notifications.filter(item => !item.is_read).length;

  const confirmRead = async (id?: string) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setWriteFailed(false);
    try {
      const confirmed = id === undefined ? await markAllRead() : await markAsRead(id);
      setWriteFailed(!confirmed);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  return (
    <main className="min-h-screen bg-background pb-20 max-w-lg mx-auto">
      <MerchantPageHeader
        title="Notifications"
        subtitle={loading || error ? undefined : unreadCount === 1 ? "1 non lue" : `${unreadCount} non lues`}
        right={!loading && !error && unreadCount > 0 && (
          <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void confirmRead()}>
            <CheckCheck size={14} aria-hidden="true" />
            Tout marquer comme lu
          </Button>
        )}
      />

      {writeFailed && (
        <p role="alert" className="px-4 py-3 text-sm text-destructive">
          Impossible de confirmer la lecture. Réessayez.
        </p>
      )}
      {loading ? (
        <p role="status" className="py-12 text-center text-sm text-muted-foreground">Chargement des notifications…</p>
      ) : error ? (
        <div className="space-y-3 px-4 py-12 text-center">
          <p role="alert">Impossible de charger les notifications.</p>
          <Button type="button" variant="outline" onClick={() => void refresh()}>Réessayer</Button>
        </div>
      ) : notifications.length === 0 ? (
        <div className="text-center py-20">
          <Bell size={40} aria-hidden="true" className="mx-auto text-muted-foreground mb-3" />
          <p className="text-muted-foreground">Aucune notification</p>
        </div>
      ) : (
        <ul className="divide-y divide-border">
          {notifications.map(item => (
            <li key={item.id} className={`flex items-start gap-3 p-4 ${item.is_read ? "" : "bg-primary/5"}`}>
              <div className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${item.is_read ? "bg-muted" : "bg-primary/10"}`}>
                <Bell size={20} aria-hidden="true" className={item.is_read ? "text-muted-foreground" : "text-primary"} />
              </div>
              <div className="min-w-0 flex-1">
                <h2 className={`text-sm break-words ${item.is_read ? "" : "font-semibold"}`}>{item.title}</h2>
                <p className="text-xs text-muted-foreground mt-0.5 whitespace-pre-line break-words">{item.body}</p>
                <div className="mt-2 flex flex-wrap items-center gap-3 text-xs">
                  {!item.is_read && (
                    <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void confirmRead(item.id)}>
                      Marquer comme lue
                    </Button>
                  )}
                  {item.link && merchantDestinations.has(item.link) && (
                    <Link to={item.link} className="text-primary underline">Ouvrir</Link>
                  )}
                </div>
              </div>
              <time dateTime={item.created_at} className="text-xs text-muted-foreground whitespace-nowrap shrink-0">
                {formatRelativeTime(item.created_at)}
              </time>
            </li>
          ))}
        </ul>
      )}
      <MerchantBottomNav />
    </main>
  );
};

const MerchantNotifications = () => {
  const { user, loading, refresh } = useOwnedAccount();
  if (loading) return <p role="status" className="py-12 text-center">Chargement de la session…</p>;
  if (!user) return (
    <main className="min-h-screen bg-background p-5">
      <OwnedMessagingLogin onReady={() => { void refresh(); }} />
    </main>
  );
  if (!user.roles.includes("merchant") && !user.roles.includes("admin")) return <Navigate to="/compte" replace />;
  return <MerchantNotificationInbox key={user.id} />;
};

export default MerchantNotifications;
