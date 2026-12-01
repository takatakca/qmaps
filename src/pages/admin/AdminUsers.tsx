import { useEffect, useMemo, useState, type FormEvent } from "react";
import AdminLayout from "@/components/admin/AdminLayout";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card } from "@/components/ui/card";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { formatDistanceToNow } from "date-fns";
import { fr } from "date-fns/locale";

interface Profile {
  id: string;
  display_name: string | null;
  avatar_url: string | null;
  email: string | null;
  created_at: string;
}

const PROFILE_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
type ProfileScope = { id: string | null; attempt: number };
type ProfileRead = { scope: ProfileScope; rows: Profile[] | null };

function AdminProfileList() {
  const [draft, setDraft] = useState("");
  const [profileId, setProfileId] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [read, setRead] = useState<ProfileRead | null>(null);
  const scope = useMemo<ProfileScope>(() => ({ id: profileId, attempt }), [profileId, attempt]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void (async () => {
      try {
        let rows: Profile[];
        if (scope.id) {
          // The exact lookup deliberately uses only the existing non-email column grants.
          const { data, error } = await supabase.from("profiles").select("id,display_name,avatar_url,created_at")
            .eq("id", scope.id).abortSignal(signal).maybeSingle();
          if (error || (data && data.id !== scope.id)) throw new Error("Profil non confirmé");
          rows = data ? [{ ...data, email: null }] : [];
        } else {
          const { data, error } = await supabase.rpc("admin_list_profiles", { _limit: 100 }).abortSignal(signal);
          if (error || !Array.isArray(data)) throw new Error("Liste non confirmée");
          rows = data;
        }
        if (!signal.aborted) setRead({ scope, rows });
      } catch {
        if (!signal.aborted) setRead({ scope, rows: null });
      }
    })();
    return () => controller.abort();
  }, [scope]);

  const current = read?.scope === scope ? read : null;
  const search = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const id = draft.trim().toLowerCase();
    if (!PROFILE_ID.test(id)) { setInvalid(true); return; }
    setInvalid(false);
    setProfileId(id);
    setAttempt(value => value + 1);
  };

  return (
    <div className="space-y-4">
      <form onSubmit={search} className="space-y-2">
        <Label htmlFor="admin-profile-id">Identifiant du profil (UUID)</Label>
        <div className="flex flex-wrap gap-2">
          <Input id="admin-profile-id" className="w-full sm:w-80" value={draft} autoComplete="off" aria-invalid={invalid}
            onChange={event => { setDraft(event.target.value); setInvalid(false); }} />
          <Button type="submit">Rechercher le profil</Button>
        </div>
        {invalid && <p role="alert" className="text-sm text-destructive">Saisissez un identifiant UUID valide.</p>}
      </form>

      {profileId ? (
        <div className="space-y-2">
          <p className="break-all text-sm text-muted-foreground">Profil recherché <span className="font-mono">{profileId}</span></p>
          <p className="text-xs text-muted-foreground">Cette recherche ne demande pas le courriel.</p>
          <Button type="button" variant="outline" onClick={() => { setProfileId(null); setDraft(""); setInvalid(false); }}>
            Revenir aux profils récents
          </Button>
        </div>
      ) : <p className="text-sm text-muted-foreground">100 profils les plus récents au maximum.</p>}

      {!current ? (
        <p role="status" className="text-muted-foreground">Chargement…</p>
      ) : current.rows === null ? (
        <div className="space-y-2">
          <p role="alert">{profileId ? "Impossible de lire le profil." : "Impossible de lire les profils récents."}</p>
          <Button type="button" variant="outline" onClick={() => setAttempt(value => value + 1)}>Réessayer</Button>
        </div>
      ) : current.rows.length === 0 ? (
        <Card className="p-8 text-center">
          <p className="text-muted-foreground">{profileId ? "Aucun profil trouvé pour cet identifiant." : "Aucun profil récent."}</p>
        </Card>
      ) : (
        <div className="space-y-2">
          {current.rows.map(u => (
            <Card key={u.id} className="p-3 flex items-center gap-3">
              <Avatar className="h-10 w-10">
                <AvatarImage src={u.avatar_url || undefined} />
                <AvatarFallback>{(u.display_name || u.email || "?").charAt(0).toUpperCase()}</AvatarFallback>
              </Avatar>
              <div className="flex-1 min-w-0">
                <p className="font-medium truncate">{u.display_name || "Sans nom"}</p>
                {!profileId && <p className="text-xs text-muted-foreground truncate">{u.email || "—"}</p>}
              </div>
              <span className="text-xs text-muted-foreground shrink-0">
                {formatDistanceToNow(new Date(u.created_at), { addSuffix: true, locale: fr })}
              </span>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

const AdminUsers = () => {
  const { user } = useAuth();
  return <AdminLayout title="Utilisateurs">{user && <AdminProfileList key={user.id} />}</AdminLayout>;
};

export default AdminUsers;
