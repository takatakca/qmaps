import { useEffect, useState, useCallback, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import AdminLayout from "@/components/admin/AdminLayout";
import { supabase } from "@/integrations/supabase/client";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";

interface Business {
  id: string;
  name: string;
  city: string;
  is_active: boolean;
  is_claimed: boolean;
  owner_user_id: string | null;
  takatak_client_id: string | null;
  created_at: string;
}

interface Claim {
  id: string;
  business_id: string;
  user_id: string;
  status: string;
  note: string | null;
  created_at: string;
}

const CLIENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const AdminBusinesses = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = searchParams.get("tab") === "claims" ? "claims" : "businesses";
  const selectTab = (value: string) => {
    if (tab === value || (value !== "claims" && value !== "businesses")) return;
    const next = new URLSearchParams(searchParams);
    if (value === "claims") next.set("tab", "claims");
    else next.delete("tab");
    setSearchParams(next);
  };
  const [businesses, setBusinesses] = useState<Business[]>([]);
  const [claims, setClaims] = useState<Claim[]>([]);
  const [clientDrafts, setClientDrafts] = useState<Record<string, string>>({});
  const [linkPending, setLinkPending] = useState<Record<string, boolean>>({});
  const linkWrites = useRef(new Set<string>());
  const [visibility, setVisibility] = useState<Record<string, "pending" | "unconfirmed">>({});
  const visibilityChecks = useRef(new Set<string>());
  const [loading, setLoading] = useState(true);
  const { toast } = useToast();

  const load = useCallback(async () => {
    setLoading(true);
    const [{ data: biz }, { data: cl }] = await Promise.all([
      supabase.from("businesses").select("id,name,city,is_active,is_claimed,owner_user_id,takatak_client_id,created_at")
        .order("created_at", { ascending: false }).limit(100),
      supabase.from("business_claims").select("*").eq("status", "pending").order("created_at", { ascending: false }),
    ]);
    setBusinesses((biz as Business[]) || []);
    setClaims((cl as Claim[]) || []);
    setLoading(false);
  }, []);

  useEffect(() => { void load(); }, [load]);

  const showVisibility = (id: string, active: boolean) => {
    setBusinesses(rows => rows.map(row => row.id === id ? { ...row, is_active: active } : row));
  };

  const readVisibility = async (id: string) => {
    try {
      const { data, error } = await supabase.from("businesses").select("id,is_active").eq("id", id).maybeSingle();
      if (error || data?.id !== id || typeof data.is_active !== "boolean") return false;
      showVisibility(id, data.is_active);
      return true;
    } catch {
      return false;
    }
  };

  const checkVisibility = async (id: string, operation: () => Promise<boolean>) => {
    if (visibilityChecks.current.has(id)) return;
    visibilityChecks.current.add(id);
    setVisibility(value => ({ ...value, [id]: "pending" }));
    let verified = false;
    try {
      verified = await operation();
    } finally {
      visibilityChecks.current.delete(id);
      setVisibility(({ [id]: _finished, ...current }) => verified ? current : ({ ...current, [id]: "unconfirmed" }));
    }
  };

  const toggleActive = (id: string, current: boolean) => {
    if (visibility[id] === "unconfirmed") return;
    return checkVisibility(id, async () => {
      const next = !current;
      try {
        const { data, error } = await supabase.from("businesses").update({ is_active: next })
          .eq("id", id).eq("is_active", current).select("id,is_active").maybeSingle();
        if (error || data?.id !== id || data.is_active !== next) throw new Error("Visibilité non confirmée");
        showVisibility(id, next);
        toast({ title: current ? "Désactivée" : "Réactivée" });
        return true;
      } catch {
        toast({ title: "Visibilité non confirmée", description: "L’état est relu sans renvoyer le changement.", variant: "destructive" });
        return readVisibility(id);
      }
    });
  };

  const recheckVisibility = (id: string) => checkVisibility(id, async () => {
    const verified = await readVisibility(id);
    if (!verified) toast({ title: "Impossible de relire la visibilité", variant: "destructive" });
    return verified;
  });

  const approveClaim = async (claim: Claim) => {
    const { error: bizErr } = await supabase.from("businesses")
      .update({ owner_user_id: claim.user_id, is_claimed: true })
      .eq("id", claim.business_id);
    if (bizErr) { toast({ title: "Erreur", description: bizErr.message, variant: "destructive" }); return; }

    const { error: clErr } = await supabase.from("business_claims")
      .update({ status: "approved" }).eq("id", claim.id);
    if (clErr) { toast({ title: "Erreur claim", description: clErr.message, variant: "destructive" }); return; }

    await supabase.from("user_roles").upsert({ user_id: claim.user_id, role: "merchant" }, { onConflict: "user_id,role", ignoreDuplicates: true });

    toast({ title: "Réclamation approuvée" });
    void load();
  };

  const showConfirmedClientLink = (id: string, clientId: string | null) => {
    setBusinesses(rows => rows.map(row => row.id === id ? { ...row, takatak_client_id: clientId } : row));
  };

  const refreshClientLink = async (id: string) => {
    try {
      const { data, error } = await supabase.from("businesses").select("id,takatak_client_id").eq("id", id).maybeSingle();
      if (!error && data?.id === id && (data.takatak_client_id === null || CLIENT_ID.test(data.takatak_client_id))) {
        showConfirmedClientLink(id, data.takatak_client_id);
      }
    } catch { /* Keep the draft if the separate read cannot verify the current link. */ }
  };

  const saveClientLink = async (business: Business) => {
    if (linkWrites.current.has(business.id)) return;
    const clientId = (clientDrafts[business.id] ?? business.takatak_client_id ?? "").trim().toLowerCase();
    if (clientId && !CLIENT_ID.test(clientId)) {
      toast({ title: "Identifiant invalide", description: "L'espace TAKATAK doit être un UUID, ou vide pour retirer le lien.", variant: "destructive" });
      return;
    }
    linkWrites.current.add(business.id);
    setLinkPending(current => ({ ...current, [business.id]: true }));
    const value = clientId || null;
    try {
      let update = supabase.from("businesses").update({ takatak_client_id: value }).eq("id", business.id);
      update = business.takatak_client_id === null
        ? update.is("takatak_client_id", null)
        : update.eq("takatak_client_id", business.takatak_client_id);
      const { data, error } = await update.select("id,takatak_client_id").maybeSingle();
      if (error || data?.id !== business.id || data.takatak_client_id !== value) throw new Error("Lien non confirmé");
      showConfirmedClientLink(business.id, value);
      setClientDrafts(current => {
        if (current[business.id]?.trim().toLowerCase() !== clientId) return current;
        const { [business.id]: _submitted, ...remaining } = current;
        return remaining;
      });
      toast({ title: clientId ? "Espace TAKATAK enregistré" : "Lien TAKATAK retiré" });
    } catch {
      toast({ title: "Association non confirmée", description: "Votre saisie est conservée. Vérifiez le dernier lien connu avant de réessayer.", variant: "destructive" });
      await refreshClientLink(business.id);
    } finally {
      linkWrites.current.delete(business.id);
      setLinkPending(({ [business.id]: _finished, ...current }) => current);
    }
  };

  const rejectClaim = async (claim: Claim) => {
    const { error } = await supabase.from("business_claims").update({ status: "rejected" }).eq("id", claim.id);
    if (error) toast({ title: "Erreur", description: error.message, variant: "destructive" });
    else { toast({ title: "Réclamation rejetée" }); void load(); }
  };

  return (
    <AdminLayout title="Entreprises">
      <Tabs value={tab} onValueChange={selectTab}>
        <TabsList>
          <TabsTrigger value="businesses">Entreprises</TabsTrigger>
          <TabsTrigger value="claims">Réclamations ({claims.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="businesses" className="space-y-3 mt-4">
          {loading ? <p className="text-muted-foreground">Chargement...</p> :
            businesses.length === 0 ? <Card className="p-8 text-center"><p className="text-muted-foreground">Aucune entreprise.</p></Card> :
            businesses.map(b => (
              <Card key={b.id} className="p-4 flex items-center justify-between gap-3 flex-wrap">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="font-medium">{b.name}</p>
                    {visibility[b.id] === "unconfirmed" ? (
                      <Badge variant="outline">Visibilité à vérifier</Badge>
                    ) : !b.is_active && <Badge variant="destructive">Désactivée</Badge>}
                    {b.is_claimed && <Badge variant="outline">Revendiquée</Badge>}
                  </div>
                  <p className="text-sm text-muted-foreground">{b.city}</p>
                  {b.takatak_client_id ? (
                    <p className="text-xs text-muted-foreground">Dernier lien connu <span className="break-all font-mono">{b.takatak_client_id}</span></p>
                  ) : null}
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <input
                    aria-label={`Espace TAKATAK pour ${b.name}`}
                    className="h-9 w-64 rounded-md border border-input bg-background px-2 text-xs"
                    placeholder="UUID espace TAKATAK"
                    disabled={linkPending[b.id]}
                    value={clientDrafts[b.id] ?? b.takatak_client_id ?? ""}
                    onChange={(event) => setClientDrafts((current) => ({ ...current, [b.id]: event.target.value }))}
                  />
                  <Button type="button" size="sm" variant="outline" disabled={linkPending[b.id]} onClick={() => void saveClientLink(b)}>
                    {linkPending[b.id] ? "Enregistrement…" : "Lier"}
                  </Button>
                  <Button type="button" size="sm" variant={b.is_active ? "outline" : "default"} disabled={!!visibility[b.id]}
                    onClick={() => void toggleActive(b.id, b.is_active)}>
                    {visibility[b.id] === "pending" ? "Vérification…" : b.is_active ? "Désactiver" : "Réactiver"}
                  </Button>
                  {visibility[b.id] === "unconfirmed" && (
                    <Button type="button" size="sm" variant="outline" onClick={() => void recheckVisibility(b.id)}>Relire la visibilité</Button>
                  )}
                </div>
              </Card>
            ))
          }
        </TabsContent>

        <TabsContent value="claims" className="space-y-3 mt-4">
          {claims.length === 0 ? (
            <Card className="p-8 text-center"><p className="text-muted-foreground">Aucune réclamation en attente.</p></Card>
          ) : claims.map(c => (
            <Card key={c.id} className="p-4">
              <p className="text-sm">Entreprise : <span className="font-mono text-xs">{c.business_id}</span></p>
              <p className="text-sm">Utilisateur : <span className="font-mono text-xs">{c.user_id}</span></p>
              {c.note && <p className="text-sm mt-2 p-2 bg-muted rounded">{c.note}</p>}
              <div className="flex gap-2 mt-3">
                <Button size="sm" onClick={() => approveClaim(c)}>Approuver</Button>
                <Button size="sm" variant="outline" onClick={() => rejectClaim(c)}>Rejeter</Button>
              </div>
            </Card>
          ))}
        </TabsContent>
      </Tabs>
    </AdminLayout>
  );
};

export default AdminBusinesses;
