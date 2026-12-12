import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import BottomNav from "@/components/BottomNav";
import {
  User, Star, MapPin, Settings, LogOut, LogIn, Store, Camera, Bell,
  QrCode, ChevronRight, MessageCircle, Heart, Activity, Eye,
  HelpCircle, Shield, ImageIcon, Briefcase, Sparkles
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

function ProfileAccount({ accountId, signOut }: { accountId: string; signOut: () => Promise<void> }) {
  const navigate = useNavigate();
  const [impactTab, setImpactTab] = useState<"reviews" | "photos">("reviews");
  const profile = useQuery({
    queryKey: ["classic-profile-name", accountId],
    retry: false,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.from("profiles").select("id,display_name")
        .eq("id", accountId).abortSignal(signal).maybeSingle();
      if (error || (data && data.id !== accountId)) throw new Error("Profil non confirmé");
      return data?.display_name ?? null;
    },
  });
  const reviews = useQuery({
    queryKey: ["classic-profile-review-count", accountId],
    retry: false,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const { count, error } = await supabase.from("reviews").select("id", { count: "exact", head: true })
        .eq("user_id", accountId).abortSignal(signal);
      if (error || count === null || !Number.isSafeInteger(count) || count < 0) throw new Error("Compteur non confirmé");
      return count;
    },
  });
  const displayName = profile.isSuccess && profile.data ? profile.data : "Utilisateur";
  const reviewCount = reviews.isSuccess ? reviews.data : "—";

  const actionButtons = [
    { icon: Star, label: "Ajouter\nun avis", action: () => navigate("/add-review") },
    { icon: Camera, label: "Ajouter\nune photo", action: () => navigate("/add-photo") },
    { icon: Store, label: "Ajouter\ncommerce", action: () => navigate("/add-business") },
  ];

  const contributionItems = [
    { label: "Avis", count: reviewCount, icon: Star, path: "/my-reviews" },
    { label: "Commerces ajoutés", count: null, icon: Store, path: "/added-businesses" },
  ];

  const communityItems = [
    { icon: Briefcase, label: "Mes projets", path: "/projects" },
    { icon: Sparkles, label: "Services au Québec", path: "/services" },
    { icon: MessageCircle, label: "Messages", path: "/messages" },
    { icon: Heart, label: "Compliments", path: "/compliments" },
    { icon: MapPin, label: "Événements", path: "/events" },
    { icon: Activity, label: "Fil d'activité", path: "/activity" },
    { icon: MessageCircle, label: "Discussions", path: "/talk" },
  ];

  const accountItems = [
    { icon: Store, label: "Espace Professionnel", path: "/merchant" },
    { icon: Settings, label: "Préférences", path: "/preferences" },
    { icon: User, label: "Profil", path: "/edit-profile" },
    { icon: HelpCircle, label: "Support", path: "/support" },
    { icon: Settings, label: "Paramètres", path: "/settings" },
  ];

  return (
    <div className="min-h-screen bg-background pb-20 max-w-lg mx-auto">
      {/* Header actions */}
      <div className="flex items-center justify-end gap-3 px-4 pt-4">
        <button onClick={() => navigate("/notifications")} aria-label="Notifications" className="p-2">
          <Bell size={22} className="text-foreground" />
        </button>
        <Link to="/qr-code" aria-label="Partager QMAPS" className="flex min-h-11 min-w-11 items-center justify-center">
          <QrCode size={22} className="text-foreground" aria-hidden="true" />
        </Link>
      </div>

      {/* Profile header */}
      <div className="flex flex-col items-center px-4 pb-4">
        <div className="w-20 h-20 rounded-full bg-muted flex items-center justify-center mb-3">
          <span className="text-3xl font-bold text-muted-foreground">{displayName.charAt(0).toUpperCase()}</span>
        </div>
        <h1 className="font-heading text-2xl font-bold text-foreground">{displayName}</h1>
        <p className="text-sm text-muted-foreground mt-0.5">Montréal, QC, Canada</p>
        <div className="flex items-center gap-4 mt-1.5 text-xs text-muted-foreground">
          <span className="flex items-center gap-1"><User size={12} /> 0</span>
          <span className="flex items-center gap-1"><Star size={12} /> {reviewCount}</span>
          <span className="flex items-center gap-1"><ImageIcon size={12} /> 0</span>
        </div>
      </div>

      {profile.isError && (
        <div className="space-y-1 px-4 pb-4">
          <p role="alert" className="text-sm">Impossible de lire votre profil.</p>
          <Button type="button" variant="outline" disabled={profile.isFetching} onClick={() => void profile.refetch()}>
            Relire mon profil
          </Button>
        </div>
      )}
      {reviews.isError && (
        <div className="space-y-1 px-4 pb-4">
          <p role="alert" className="text-sm">Impossible de lire le nombre d’avis.</p>
          <Button type="button" variant="outline" disabled={reviews.isFetching} onClick={() => void reviews.refetch()}>
            Relire le nombre d’avis
          </Button>
        </div>
      )}

      {/* Action buttons */}
      <div className="flex justify-around px-6 pb-4">
        {actionButtons.map(btn => (
          <button key={btn.label} onClick={btn.action} className="flex flex-col items-center gap-2">
            <div className="w-14 h-14 rounded-full border-2 border-border flex items-center justify-center hover:bg-accent transition-colors">
              <btn.icon size={22} className="text-muted-foreground" />
            </div>
            <span className="text-[10px] text-foreground font-medium text-center whitespace-pre-line leading-tight">{btn.label}</span>
          </button>
        ))}
      </div>

      {/* Pro CTA — visible to every signed-in client; the merchant page handles already-pro users */}
      <div className="px-4 pb-4">
        <button
          onClick={() => navigate("/auth?role=merchant")}
          className="w-full rounded-2xl bg-brand-gradient text-primary-foreground p-4 shadow-elevated flex items-center justify-between gap-3 text-left"
        >
          <div>
            <p className="font-heading text-sm font-bold">Devenir professionnel</p>
            <p className="text-xs opacity-90 mt-0.5">Recevez des demandes de clients du Québec</p>
          </div>
          <ChevronRight size={20} className="shrink-0" />
        </button>
      </div>

      <div className="h-2 bg-muted" />

      {/* My Impact */}
      <div className="px-4 py-5">
        <h2 className="font-heading text-lg font-bold text-foreground mb-3">Mon impact</h2>
        <div className="flex gap-2 mb-4 border-b border-border">
          {(["reviews", "photos"] as const).map(tab => (
            <button
              key={tab}
              onClick={() => setImpactTab(tab)}
              className={`pb-2 px-3 text-sm font-medium transition-colors ${impactTab === tab ? "text-foreground border-b-2 border-primary" : "text-muted-foreground"}`}
            >
              {tab === "reviews" ? "Avis" : "Photos"}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="bg-muted rounded-xl p-4">
            <p className="text-xs text-muted-foreground">réactions totales</p>
            <p className="text-2xl font-bold text-foreground mt-1">{reviewCount}</p>
          </div>
          <div className="bg-muted rounded-xl p-4">
            <p className="text-xs text-muted-foreground">vues 90 derniers jours</p>
            <p className="text-2xl font-bold text-foreground mt-1">0</p>
          </div>
        </div>

        {/* Activity feed placeholder */}
        <div className="mt-4 text-center py-6">
          <p className="text-sm text-muted-foreground">Aucune activité récente</p>
          <p className="text-xs text-muted-foreground mt-1">Commencez à écrire des avis!</p>
        </div>
      </div>

      <div className="h-2 bg-muted" />

      {/* Recently viewed */}
      <div className="px-4 py-5">
        <h2 className="font-heading text-lg font-bold text-foreground mb-3">Récemment consultés</h2>
        <Link to="/historique" className="inline-flex min-h-10 items-center gap-2 text-sm text-primary underline">
          Consulter mon historique <ChevronRight aria-hidden size={16} />
        </Link>
      </div>

      <div className="h-2 bg-muted" />

      {/* Contributions */}
      <div className="px-4 py-5">
        <h2 className="font-heading text-lg font-bold text-foreground mb-3">Contributions</h2>
        {contributionItems.map(item => (
          <button key={item.label} onClick={() => navigate(item.path)} className="w-full flex items-center justify-between py-2.5">
            <div className="flex items-center gap-3">
              <item.icon size={18} className="text-muted-foreground" />
              <span className="text-sm text-foreground">{item.label}</span>
              {item.count !== null && <span className="text-sm font-semibold text-foreground">{item.count}</span>}
            </div>
            <ChevronRight size={16} className="text-muted-foreground" />
          </button>
        ))}
      </div>

      <div className="h-2 bg-muted" />

      {/* Community */}
      <div className="px-4 py-5">
        <h2 className="font-heading text-lg font-bold text-foreground mb-3">Communauté</h2>
        {communityItems.map(item => (
          <button key={item.label} onClick={() => navigate(item.path)} className="w-full flex items-center justify-between py-2.5">
            <div className="flex items-center gap-3">
              <item.icon size={18} className="text-muted-foreground" />
              <span className="text-sm text-foreground">{item.label}</span>
            </div>
            <div className="flex items-center gap-2">
              {"badge" in (item) && typeof (item).badge === "number" && (item).badge > 0 && (
                <span className="bg-primary text-primary-foreground text-[9px] font-bold px-1.5 py-0.5 rounded-full">{(item).badge}</span>
              )}
              <ChevronRight size={16} className="text-muted-foreground" />
            </div>
          </button>
        ))}
      </div>

      <div className="h-2 bg-muted" />

      {/* Your activity */}
      <div className="px-4 py-5">
        <h2 className="font-heading text-lg font-bold text-foreground mb-3">Votre activité</h2>
        <button onClick={() => navigate("/activity")} className="w-full flex items-center justify-between py-2.5">
          <div className="flex items-center gap-3">
            <Activity size={18} className="text-muted-foreground" />
            <span className="text-sm text-foreground">Activité</span>
          </div>
          <ChevronRight size={16} className="text-muted-foreground" />
        </button>
      </div>

      <div className="h-2 bg-muted" />

      {/* Account */}
      <div className="px-4 py-5">
        <h2 className="font-heading text-lg font-bold text-foreground mb-3">Compte</h2>
        {accountItems.map((item, i) => (
          <button key={`${item.label}-${i}`} onClick={() => item.path && navigate(item.path)} className="w-full flex items-center justify-between py-2.5">
            <div className="flex items-center gap-3">
              <item.icon size={18} className="text-muted-foreground" />
              <span className="text-sm text-foreground">{item.label}</span>
            </div>
            <ChevronRight size={16} className="text-muted-foreground" />
          </button>
        ))}
        <button
          onClick={async () => { await signOut(); navigate("/"); }}
          className="w-full flex items-center gap-3 py-2.5 mt-2"
        >
          <LogOut size={18} className="text-destructive" />
          <span className="text-sm font-medium text-destructive">Se déconnecter</span>
        </button>
      </div>

      <BottomNav />
    </div>
  );
}

const Profile = () => {
  const { user, loading, signOut } = useAuth();
  const navigate = useNavigate();

  if (loading) return (
    <div className="min-h-screen bg-background pb-20 max-w-lg mx-auto">
      <div className="px-4 pt-8 space-y-4">
        <div className="flex flex-col items-center gap-3">
          <Skeleton className="w-20 h-20 rounded-full" />
          <Skeleton className="h-6 w-40" />
          <Skeleton className="h-4 w-32" />
        </div>
        <div className="flex justify-around">
          {[1,2,3,4].map(i => <Skeleton key={i} className="w-16 h-16 rounded-xl" />)}
        </div>
      </div>
      <BottomNav />
    </div>
  );

  if (!user) {
    return (
      <div className="min-h-screen bg-background pb-20 max-w-lg mx-auto">
        <div className="px-4 pt-12 text-center">
          <div className="w-20 h-20 rounded-full bg-muted flex items-center justify-center mx-auto mb-4">
            <User size={36} className="text-muted-foreground" />
          </div>
          <h1 className="font-heading text-xl font-bold text-foreground mb-2">Connectez-vous</h1>
          <p className="text-sm text-muted-foreground mb-6">Accédez à vos avis, collections et plus</p>
          <div className="flex flex-col gap-3 items-center">
            <Button onClick={() => navigate("/auth")} className="rounded-full gap-2 w-56"><LogIn size={16} /> Se connecter (Client)</Button>
            <Button onClick={() => navigate("/auth?role=merchant")} variant="outline" className="rounded-full gap-2 w-56"><Store size={16} /> Espace Professionnel</Button>
          </div>
        </div>
        <BottomNav />
      </div>
    );
  }

  return <ProfileAccount key={user.id} accountId={user.id} signOut={signOut} />;
};

export default Profile;
