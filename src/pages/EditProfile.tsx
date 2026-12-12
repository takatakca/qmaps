import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft, User } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/use-toast";

type ProfileReceipt = { id: string; display_name: string | null };

function profileFor(data: unknown, accountId: string): ProfileReceipt | null {
  if (!Array.isArray(data) || data.length !== 1) return null;
  const row = data[0];
  if (row?.id !== accountId || (row.display_name !== null && typeof row.display_name !== "string")) return null;
  return row;
}

function ProfileEditor({ accountId }: { accountId: string }) {
  const navigate = useNavigate();
  const [readState, setReadState] = useState<"loading" | "ready" | "failed">("loading");
  const [savedName, setSavedName] = useState<string | null>(null);
  const [draftName, setDraftName] = useState("");
  const [saving, setSaving] = useState(false);
  const [unconfirmedName, setUnconfirmedName] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [notice, setNotice] = useState("");
  const activeRequest = useRef<AbortController | null>(null);
  const hasChanges = draftName !== (savedName ?? "");

  const confirmSave = useCallback(() => {
    toast({ title: "Profil mis à jour" });
    navigate("/profile", { replace: true });
  }, [navigate]);

  const readProfile = useCallback(async (expectedName?: string) => {
    if (activeRequest.current) return;
    const controller = new AbortController();
    activeRequest.current = controller;
    if (expectedName === undefined) setReadState("loading");
    else setChecking(true);
    try {
      const { data, error } = await supabase.from("profiles").select("id,display_name")
        .eq("id", accountId).limit(2).abortSignal(controller.signal);
      if (controller.signal.aborted) return;
      const row = error ? null : profileFor(data, accountId);
      if (!row) throw new Error("Profil non confirmé");
      if (expectedName === undefined) {
        setReadState("ready");
        setSavedName(row.display_name);
        setDraftName(row.display_name ?? "");
      } else if (row.display_name === expectedName) {
        confirmSave();
      } else {
        setSavedName(row.display_name);
        setUnconfirmedName(null);
        setNotice("Le nom enregistré ne correspond pas encore. Votre saisie est conservée.");
      }
    } catch {
      if (controller.signal.aborted) return;
      if (expectedName === undefined) setReadState("failed");
      else setNotice("Impossible de vérifier votre profil pour le moment.");
    } finally {
      if (activeRequest.current === controller) {
        activeRequest.current = null;
        if (expectedName !== undefined) setChecking(false);
      }
    }
  }, [accountId, confirmSave]);

  useEffect(() => {
    void readProfile();
    return () => {
      activeRequest.current?.abort();
      activeRequest.current = null;
    };
  }, [readProfile]);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (activeRequest.current || readState !== "ready" || unconfirmedName !== null || !hasChanges) return;
    const name = draftName;
    const controller = new AbortController();
    activeRequest.current = controller;
    setSaving(true);
    setNotice("");
    try {
      const update = supabase.from("profiles").update({ display_name: name }).eq("id", accountId);
      const matchingName = savedName === null ? update.is("display_name", null) : update.eq("display_name", savedName);
      const { data, error } = await matchingName.select("id,display_name").abortSignal(controller.signal);
      if (controller.signal.aborted) return;
      if (!error && profileFor(data, accountId)?.display_name === name) confirmSave();
      else setUnconfirmedName(name);
    } catch {
      if (!controller.signal.aborted) setUnconfirmedName(name);
    } finally {
      if (activeRequest.current === controller) {
        activeRequest.current = null;
        setSaving(false);
      }
    }
  };

  if (readState === "loading") return <p role="status" className="p-4">Chargement de votre profil…</p>;
  if (readState === "failed") {
    return <div className="p-4 space-y-3">
      <p role="alert" className="text-destructive">Impossible de charger votre profil.</p>
      <Button type="button" variant="outline" onClick={() => void readProfile()}>Relire mon profil</Button>
    </div>;
  }

  return (
    <>
      <div className="bg-muted py-8 flex justify-center">
        <div className="w-24 h-24 rounded-full bg-card border-2 border-border flex items-center justify-center">
          <User size={40} className="text-muted-foreground" aria-hidden="true" />
        </div>
      </div>
      <form onSubmit={save} className="px-4 py-6 space-y-4">
        <div>
          <label htmlFor="profile-display-name" className="text-xs text-muted-foreground mb-1 block">Nom d'affichage</label>
          <Input id="profile-display-name" value={draftName} onChange={e => setDraftName(e.target.value)} disabled={saving || unconfirmedName !== null} />
        </div>
        {unconfirmedName !== null && (
          <div className="space-y-2">
            <p role="alert" className="text-destructive">Enregistrement non confirmé. Vérifiez le profil avant de renvoyer.</p>
            <Button type="button" variant="outline" disabled={checking} onClick={() => void readProfile(unconfirmedName)}>
              {checking ? "Vérification…" : "Vérifier mon profil"}
            </Button>
          </div>
        )}
        {notice && <p role="status" className="text-muted-foreground">{notice}</p>}
        <Button type="submit" disabled={saving || unconfirmedName !== null || !hasChanges} className="w-full rounded-full">
          {saving ? "Enregistrement…" : "Enregistrer"}
        </Button>
      </form>
    </>
  );
}

const EditProfile = () => {
  const { user, loading } = useAuth();
  return (
    <main className="min-h-screen bg-background max-w-lg mx-auto">
      <div className="sticky top-0 z-20 bg-card border-b border-border flex items-center gap-3 px-4 py-3">
        <Link to="/profile" aria-label="Retour à votre profil"><ArrowLeft size={22} className="text-foreground" /></Link>
        <h1 className="font-heading text-lg font-bold text-foreground">À propos de vous</h1>
      </div>

      {loading ? <p role="status" className="p-4">Vérification de la connexion…</p> : user ?
        <ProfileEditor key={user.id} accountId={user.id} /> :
        <div className="p-4 space-y-3">
          <p>Connectez-vous pour modifier votre profil.</p>
          <Button asChild><Link to="/auth?next=profile-edit">Se connecter</Link></Button>
        </div>}
    </main>
  );
};

export default EditProfile;
