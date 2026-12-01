import { useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft, MapPin, Star, Utensils, Wrench, Sparkles } from "lucide-react";
import BottomNav from "@/components/BottomNav";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { useNotifications } from "@/hooks/useNotifications";
import { formatRelativeTime } from "@/lib/social";

const iconForType = {
  nearby: MapPin,
  review: Star,
  dining: Utensils,
  project: Wrench,
  system: Sparkles,
  message: Sparkles,
};

function siteDestination(link: string | null) {
  if (!link?.startsWith("/") || link.startsWith("//") || link.includes("\\")) return null;
  const base = "https://qmaps.invalid";
  const resolved = new URL(link, base);
  return resolved.origin === base ? link : null;
}

function NotificationInbox() {
  const { notifications, loading, error, refresh, markAsRead } = useNotifications();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const inFlight = useRef(false);

  const confirmRead = async (id: string) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setFailed(false);
    try {
      setFailed(!await markAsRead(id));
    } catch {
      setFailed(true);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  if (loading) return <p role="status" className="py-10 text-center text-sm">Chargement des notifications…</p>;
  if (error) return (
    <section className="space-y-3 px-4 py-9 text-center">
      <p role="alert">Impossible de charger vos notifications.</p>
      <Button type="button" variant="outline" onClick={() => void refresh()}>Relire mes notifications</Button>
    </section>
  );
  if (!notifications.length) return (
    <div className="py-16 text-center">
      <Sparkles size={40} aria-hidden className="mx-auto mb-3 text-muted-foreground" />
      <p className="text-muted-foreground">Aucune notification</p>
    </div>
  );

  return <>
    {failed && <p role="alert" className="px-4 py-3 text-sm">La lecture n’a pas été confirmée.</p>}
    <ul className="divide-y divide-border">
      {notifications.map(item => {
        const Icon = iconForType[item.type as keyof typeof iconForType] || Sparkles;
        const destination = siteDestination(item.link);
        return (
          <li key={item.id} className="flex items-start gap-3 p-4">
            <div className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-xl ${item.is_read ? "bg-muted" : "bg-primary/10"}`}>
              {item.image_url ? <img src={item.image_url} alt="" className="h-full w-full rounded-xl object-cover" />
                : <Icon size={24} aria-hidden className={item.is_read ? "text-muted-foreground" : "text-primary"} />}
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <h2 className="break-words text-sm font-semibold">{item.title}</h2>
              <p className="break-words text-sm">{item.body}</p>
              <div className="flex flex-wrap items-center gap-3">
                {!item.is_read && <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void confirmRead(item.id)}>
                  Marquer comme lue
                </Button>}
                {destination && <Link to={destination} className="text-sm text-primary underline">Ouvrir</Link>}
              </div>
            </div>
            <time dateTime={item.created_at} className="shrink-0 whitespace-nowrap text-xs text-muted-foreground">
              {formatRelativeTime(item.created_at)}
            </time>
          </li>
        );
      })}
    </ul>
  </>;
}

export default function Notifications() {
  const navigate = useNavigate();
  const { user, loading } = useAuth();
  return (
    <main className="mx-auto min-h-screen max-w-lg bg-background pb-20">
      <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-border bg-card px-4 py-3">
        <button type="button" aria-label="Retour" onClick={() => navigate(-1)}><ArrowLeft size={22} aria-hidden /></button>
        <h1 className="font-heading text-lg font-bold">Notifications</h1>
      </header>
      {loading ? <p role="status" className="py-10 text-center text-sm">Vérification du compte…</p>
        : !user ? <section className="space-y-3 px-4 py-9 text-center">
          <p>Connectez-vous pour consulter vos notifications.</p>
          <Button asChild><Link to="/auth?next=notifications">Se connecter</Link></Button>
        </section>
        : <NotificationInbox key={user.id} />}
      <BottomNav />
    </main>
  );
}
