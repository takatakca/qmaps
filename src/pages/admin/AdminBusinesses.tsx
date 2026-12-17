import { useEffect, useLayoutEffect, useState, useCallback, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import AdminLayout from "@/components/admin/AdminLayout";
import { supabase } from "@/integrations/supabase/client";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/useAuth";
import type { Json } from "@/integrations/supabase/types";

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
  updated_at: string;
}

const CLAIM_RECEIPT_FIELDS = "id,business_id,user_id,status" as const;

const matchesClaim = (claim: Claim, row: Pick<Claim, "id" | "business_id" | "user_id"> | null) =>
  row?.id === claim.id && row.business_id === claim.business_id && row.user_id === claim.user_id;

const validRevision = (value: unknown): value is string =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/.test(value)
  && Number.isFinite(Date.parse(value));

const confirmsApproval = (claim: Claim, receipt: Json) =>
  receipt !== null && typeof receipt === "object" && !Array.isArray(receipt)
  && receipt.claim_id === claim.id && receipt.business_id === claim.business_id && receipt.user_id === claim.user_id
  && receipt.owner_user_id === claim.user_id && receipt.status === "approved"
  && receipt.is_claimed === true && receipt.merchant === true && validRevision(receipt.updated_at);

const APPROVAL_PROBLEMS = {
  unconfirmed: "Approbation non confirmée",
  conflict: "La réclamation ou la fiche a changé",
  unavailable: "Approbation indisponible",
} as const;

type ApprovalCheck = {
  claim: Claim;
  kind: keyof typeof APPROVAL_PROBLEMS;
  replayable: boolean;
  approvedOnRead?: boolean;
};

const CLIENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BUSINESS_PAGE_SIZE = 100;
const BUSINESS_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;
type BusinessCursor = Pick<Business, "created_at" | "id">;

function businessCursor(row: Business): BusinessCursor {
  const { created_at, id } = row;
  if (typeof id !== "string" || id.length !== 36 || !CLIENT_ID.test(id) ||
      typeof created_at !== "string" || !BUSINESS_TIMESTAMP.test(created_at) ||
      created_at.trim() !== created_at || !Number.isFinite(Date.parse(created_at))) {
    throw new Error("Page suivante non confirmée");
  }
  return { created_at, id };
}

const AdminBusinessWorkspace = ({ adminId, authorization }: { adminId: string; authorization: string | null }) => {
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
  const [claimQueue, setClaimQueue] = useState<"loading" | "ready" | "unavailable">("loading");
  const [activeClaim, setActiveClaim] = useState<string | null>(null);
  const claimAction = useRef(false);
  const [unconfirmedClaims, setUnconfirmedClaims] = useState<Record<string, boolean>>({});
  const [approvalChecks, setApprovalChecks] = useState<Record<string, ApprovalCheck>>({});
  const [clientDrafts, setClientDrafts] = useState<Record<string, string>>({});
  const [linkPending, setLinkPending] = useState<Record<string, boolean>>({});
  const linkWrites = useRef(new Set<string>());
  const [visibility, setVisibility] = useState<Record<string, "pending" | "unconfirmed">>({});
  const visibilityChecks = useRef(new Set<string>());
  const [businessList, setBusinessList] = useState<"loading" | "ready" | "unavailable">("loading");
  const [businessPages, setBusinessPages] = useState<BusinessCursor[]>([]);
  const [nextBusinessPage, setNextBusinessPage] = useState<BusinessCursor | null>(null);
  const businessAfter = useRef<BusinessCursor>();
  const businessRead = useRef(0);
  const claimRead = useRef(0);
  const workspaceVersion = useRef(0);
  const { toast } = useToast();

  useLayoutEffect(() => () => {
    workspaceVersion.current++;
    businessRead.current++;
    claimRead.current++;
  }, []);

  const loadClaims = useCallback(async () => {
    const read = ++claimRead.current;
    setClaimQueue("loading");
    try {
      const { data, error } = await supabase.from("business_claims").select("*").eq("status", "pending")
        .order("created_at", { ascending: false });
      if (read !== claimRead.current) return;
      if (error || !Array.isArray(data)) throw new Error("File non confirmée");
      setClaims(data);
      setClaimQueue("ready");
    } catch {
      if (read === claimRead.current) setClaimQueue("unavailable");
    }
  }, []);

  const load = useCallback(async () => {
    const read = ++businessRead.current;
    setBusinessList("loading");
    setNextBusinessPage(null);
    try {
      let query = supabase.from("businesses").select("id,name,city,is_active,is_claimed,owner_user_id,takatak_client_id,created_at")
        .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(BUSINESS_PAGE_SIZE + 1);
      if (businessAfter.current) {
        // Retain the original timestamp precision across rows with tied dates.
        const { created_at: time, id } = businessAfter.current;
        query = query.or(`created_at.lt.${time},and(created_at.eq.${time},id.lt.${id})`);
      }
      const { data, error } = await query;
      if (read !== businessRead.current) return;
      if (error || !Array.isArray(data)) throw new Error("Liste non confirmée");
      const page = data.slice(0, BUSINESS_PAGE_SIZE);
      const next = data.length > BUSINESS_PAGE_SIZE ? businessCursor(page[BUSINESS_PAGE_SIZE - 1]) : null;
      setBusinesses(page);
      setNextBusinessPage(next);
      setBusinessList("ready");
    } catch {
      if (read === businessRead.current) setBusinessList("unavailable");
    }
  }, []);

  useEffect(() => {
    void load();
    void loadClaims();
  }, [load, loadClaims]);

  function openBusinessPage(pages: BusinessCursor[]) {
    businessAfter.current = pages.at(-1);
    setBusinessPages(pages);
    void load();
  }

  const withClaimAction = async (id: string, action: (current: () => boolean) => Promise<void>) => {
    if (claimAction.current) return;
    const version = workspaceVersion.current;
    const current = () => workspaceVersion.current === version;
    claimAction.current = true;
    setActiveClaim(id);
    try {
      await action(current);
    } finally {
      claimAction.current = false;
      if (current()) setActiveClaim(null);
    }
  };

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

  const removeClaim = (id: string) => setClaims(rows => rows.filter(row => row.id !== id));

  const fetchClaim = async (claim: Claim, auth?: string) => {
    try {
      const query = supabase.from("business_claims").select("*").eq("id", claim.id);
      if (auth) query.setHeader("Authorization", auth);
      const { data, error } = await query.maybeSingle();
      if (!error && data && matchesClaim(claim, data) && validRevision(data.updated_at) &&
          ["pending", "approved", "rejected"].includes(data.status)) return data;
    } catch { /* Keep the claim available for another exact read. */ }
    return null;
  };

  const showPendingClaim = (claim: Claim) => setClaims(rows => rows.some(row => row.id === claim.id)
    ? rows.map(row => row.id === claim.id ? claim : row)
    : [claim, ...rows]);

  const readClaim = async (claim: Claim, current: () => boolean) => {
    const data = await fetchClaim(claim);
    if (!current() || !data) return false;
    if (data.status === "pending") showPendingClaim(data);
    else {
      removeClaim(claim.id);
      if (data.status === "approved") void load();
    }
    setUnconfirmedClaims(({ [claim.id]: _confirmed, ...rest }) => rest);
    return true;
  };

  const retryClaimRead = (claim: Claim) => withClaimAction(claim.id, async current => {
    if (!await readClaim(claim, current) && current()) {
      toast({ title: "Impossible de relire la réclamation", variant: "destructive" });
    }
  });

  const clearApprovalCheck = (id: string) => setApprovalChecks(({ [id]: _settled, ...rest }) => rest);

  const canApprove = (claim: Claim) => !!authorization && claim.user_id !== adminId
    && claim.status === "pending" && validRevision(claim.updated_at);

  const requestApproval = (claim: Claim) => {
    if (!authorization || !canApprove(claim)) return;
    return withClaimAction(claim.id, async current => {
      const saveProblem = (kind: ApprovalCheck["kind"]) => {
        if (!current()) return;
        setApprovalChecks(previous => ({
          ...previous,
          [claim.id]: {
            ...previous[claim.id], claim, kind,
            replayable: kind === "unconfirmed" || previous[claim.id]?.replayable === true,
          },
        }));
        toast({ title: APPROVAL_PROBLEMS[kind], variant: "destructive" });
      };
      try {
        const { data, error, status } = await supabase.rpc("qmaps_approve_legacy_business_claim", {
          p_claim_id: claim.id,
          p_business_id: claim.business_id,
          p_user_id: claim.user_id,
          p_expected_updated_at: claim.updated_at,
        }).setHeader("Authorization", authorization);
        if (!current()) return;
        if (error?.code === "PT409") saveProblem("conflict");
        else if (error?.code === "PGRST202" || status === 404) saveProblem("unavailable");
        else if (error || !confirmsApproval(claim, data)) saveProblem("unconfirmed");
        else {
          clearApprovalCheck(claim.id);
          removeClaim(claim.id);
          toast({ title: "Réclamation approuvée" });
          await Promise.all([load(), loadClaims()]);
        }
      } catch {
        saveProblem("unconfirmed");
      }
    });
  };

  const reviewApproval = (check: ApprovalCheck) => {
    if (!authorization) return;
    const { claim } = check;
    return withClaimAction(claim.id, async current => {
      const data = await fetchClaim(claim, authorization);
      if (!current()) return;
      if (!data) {
        toast({ title: "Impossible de relire la réclamation", variant: "destructive" });
        return;
      }
      if (data.status === "pending") {
        showPendingClaim(data);
        // An unchanged pending row may still race the original transaction.
        if (!check.replayable || data.updated_at !== claim.updated_at) clearApprovalCheck(claim.id);
        return;
      }
      removeClaim(claim.id);
      if (data.status === "rejected" || !check.replayable) clearApprovalCheck(claim.id);
      else setApprovalChecks(previous => ({ ...previous, [claim.id]: { ...check, approvedOnRead: true } }));
    });
  };

  const rejectClaim = (claim: Claim) => {
    if (claim.status !== "pending" || !validRevision(claim.updated_at) || unconfirmedClaims[claim.id] || approvalChecks[claim.id]) return;
    return withClaimAction(claim.id, async current => {
      try {
        const { data, error } = await supabase.from("business_claims").update({ status: "rejected" })
          .eq("id", claim.id).eq("business_id", claim.business_id).eq("user_id", claim.user_id)
          .eq("status", "pending").eq("updated_at", claim.updated_at)
          .select(CLAIM_RECEIPT_FIELDS).maybeSingle();
        if (!current()) return;
        if (error || !data || !matchesClaim(claim, data) || data.status !== "rejected") {
          throw new Error("Rejet non confirmé");
        }
        removeClaim(claim.id);
        toast({ title: "Réclamation rejetée" });
      } catch {
        if (!current()) return;
        setUnconfirmedClaims(current => ({ ...current, [claim.id]: true }));
        toast({
          title: "Rejet non confirmé",
          description: "La demande est relue sans renvoyer la décision.",
          variant: "destructive",
        });
        await readClaim(claim, current);
      }
    });
  };

  const pendingClaims = claimQueue === "ready" ? claims : [];
  const pendingIds = new Set(pendingClaims.map(row => row.id));
  const displayedClaims = [
    ...pendingClaims.map(row => approvalChecks[row.id]?.claim ?? row),
    ...Object.values(approvalChecks).map(({ claim }) => claim).filter(claim => !pendingIds.has(claim.id)),
  ];

  return (
    <AdminLayout title="Entreprises">
      <Tabs value={tab} onValueChange={selectTab}>
        <TabsList>
          <TabsTrigger value="businesses">Entreprises</TabsTrigger>
          <TabsTrigger value="claims">Réclamations{claimQueue === "ready" ? ` (${claims.length})` : ""}</TabsTrigger>
        </TabsList>

        <TabsContent value="businesses" className="space-y-3 mt-4">
          {businessList === "loading" ? <p role="status" className="text-muted-foreground">Chargement des entreprises…</p> :
            businessList === "unavailable" ? (
              <Card className="space-y-2 p-4">
                <p role="alert">Impossible de lire les entreprises.</p>
                <Button type="button" size="sm" variant="outline" onClick={() => void load()}>Réessayer la lecture des entreprises</Button>
              </Card>
            ) : businesses.length === 0 ? <Card className="p-8 text-center"><p className="text-muted-foreground">
              {businessPages.length ? "Aucune entreprise sur cette page." : "Aucune entreprise."}
            </p></Card> :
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
          {(businessPages.length > 0 || nextBusinessPage !== null) && (
            <nav aria-label="Pages des entreprises" className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="outline" disabled={!businessPages.length || businessList === "loading"}
                onClick={() => openBusinessPage(businessPages.slice(0, -1))}>Entreprises plus récentes</Button>
              <span className="text-sm text-muted-foreground">Page {businessPages.length + 1}</span>
              <Button type="button" variant="outline" disabled={!nextBusinessPage || businessList !== "ready"}
                onClick={() => { if (nextBusinessPage) openBusinessPage([...businessPages, nextBusinessPage]); }}>Entreprises plus anciennes</Button>
            </nav>
          )}
        </TabsContent>

        <TabsContent value="claims" className="space-y-3 mt-4">
          {claimQueue === "loading" && (
            <p role="status" className="text-muted-foreground">Chargement des réclamations…</p>
          )}
          {claimQueue === "unavailable" && (
            <Card className="space-y-2 p-4">
              <p role="alert">Impossible de lire les réclamations.</p>
              <Button type="button" size="sm" variant="outline" disabled={activeClaim !== null} onClick={() => void loadClaims()}>
                Réessayer la lecture des réclamations
              </Button>
            </Card>
          )}
          {claimQueue === "ready" && displayedClaims.length === 0 && (
            <Card className="p-8 text-center"><p className="text-muted-foreground">Aucune réclamation en attente.</p></Card>
          )}
          {displayedClaims.map(c => {
            const check = approvalChecks[c.id];
            return (
              <Card key={c.id} className="p-4">
                <p className="text-sm">Entreprise : <span className="font-mono text-xs">{c.business_id}</span></p>
                <p className="text-sm">Utilisateur : <span className="font-mono text-xs">{c.user_id}</span></p>
                {c.note && <p className="text-sm mt-2 p-2 bg-muted rounded">{c.note}</p>}
                {check && (
                  <p role="status" className="text-sm mt-2">
                    {APPROVAL_PROBLEMS[check.kind]}.
                    {check.approvedOnRead && " Le dossier est approuvé dans la file. Le reçu complet reste à vérifier."}
                    {check.replayable && " La relance utilise la même demande."}
                  </p>
                )}
                <div className="flex flex-wrap gap-2 mt-3">
                  <Button size="sm" disabled={activeClaim !== null || !!check || unconfirmedClaims[c.id] || !canApprove(c)}
                    onClick={() => void requestApproval(c)}>Approuver</Button>
                  <Button size="sm" variant="outline" disabled={activeClaim !== null || !!check || unconfirmedClaims[c.id] || !validRevision(c.updated_at)}
                    onClick={() => void rejectClaim(c)}>Rejeter</Button>
                  {(check || unconfirmedClaims[c.id]) && (
                    <Button type="button" size="sm" variant="outline" disabled={activeClaim !== null || (!!check && !authorization)}
                      onClick={() => void (check ? reviewApproval(check) : retryClaimRead(c))}>Relire la réclamation</Button>
                  )}
                  {check?.replayable && (
                    <Button type="button" size="sm" variant="outline" disabled={activeClaim !== null || !canApprove(check.claim)}
                      onClick={() => void requestApproval(check.claim)}>Reprendre l’approbation</Button>
                  )}
                </div>
              </Card>
            );
          })}
        </TabsContent>
      </Tabs>
    </AdminLayout>
  );
};

const AdminBusinesses = () => {
  const { user, session } = useAuth();
  if (!user) return null;
  const authorization = session?.user.id === user.id && session.access_token ? `Bearer ${session.access_token}` : null;
  return <AdminBusinessWorkspace key={user.id} adminId={user.id} authorization={authorization} />;
};

export default AdminBusinesses;
