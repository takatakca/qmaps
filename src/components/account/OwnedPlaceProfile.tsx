import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ownedApi, QmapsRequestError } from "@/lib/ownedApi";

export type OwnedProfile = { id: string; name: string; description: string | null };
type ProfileFields = { name: string; description: string };
type Draft = ProfileFields & { baseline: ProfileFields };
const fields = (profile: OwnedProfile): ProfileFields => ({ name: profile.name, description: profile.description ?? "" });
const sameFields = (a: ProfileFields, b: ProfileFields) => a.name === b.name && a.description === b.description;

function ProfileEditor({ profile, refreshing, failedRefresh, retry, save }: {
  profile: OwnedProfile;
  refreshing: boolean;
  failedRefresh: boolean;
  retry: () => void;
  save: (profile: ProfileFields) => Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const current = fields(profile);
  const { name, description } = draft ?? current;
  const changes = { name: name.trim(), description: description.trim() };
  const conflict = draft !== null && !sameFields(draft.baseline, current);
  const canSave = draft !== null && Boolean(changes.name) && !sameFields(changes, current) && !conflict && !busy && !refreshing && !failedRefresh;

  function edit(next: ProfileFields) {
    setDraft(sameFields(next, current) ? null : { ...next, baseline: draft?.baseline ?? current });
    setStatus(null);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSave) return;
    setBusy(true);
    setStatus(null);
    try {
      await save(changes);
      setDraft(null);
      setStatus({ ok: true, text: "Fiche enregistrée." });
    } catch (error) {
      setStatus({ ok: false, text: error instanceof Error ? error.message : "Modifications non enregistrées." });
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="space-y-3 rounded-xl border p-4" onSubmit={submit}>
      <h3 className="font-semibold">Modifier ma fiche</h3>
      <div className="space-y-1">
        <Label htmlFor="owned-profile-name">Nom affiché</Label>
        <Input id="owned-profile-name" value={name} required maxLength={512} disabled={busy}
          onChange={e => edit({ name: e.target.value, description })} />
      </div>
      <div className="space-y-1">
        <Label htmlFor="owned-profile-description">Description</Label>
        <Textarea id="owned-profile-description" value={description} maxLength={2000} disabled={busy}
          onChange={e => edit({ name, description: e.target.value })} />
      </div>
      {failedRefresh ? <div className="space-y-2">
        <p role="alert">Impossible de revérifier la fiche.{draft && " Votre brouillon est conservé."}</p>
        <Button type="button" variant="outline" disabled={refreshing || busy} onClick={retry}>Réessayer</Button>
      </div> : conflict && <div className="space-y-2">
        <p role="alert">La fiche a changé pendant votre modification. Copiez votre brouillon au besoin avant de charger la version actuelle.</p>
        <Button type="button" variant="outline" disabled={busy || refreshing} onClick={() => { setDraft(null); setStatus(null); }}>
          Charger la version actuelle
        </Button>
      </div>}
      <Button type="submit" disabled={!canSave}>Enregistrer les modifications</Button>
      {status && !conflict && !failedRefresh && <p role={status.ok ? "status" : "alert"}>{status.text}</p>}
    </form>
  );
}

export default function OwnedPlaceProfile({ place, viewer, onSave }: {
  place: string;
  viewer: string;
  onSave?: (profile: OwnedProfile) => void;
}) {
  const cache = useQueryClient();
  const endpoint = `places/${encodeURIComponent(place)}/profile?${new URLSearchParams({ account: viewer })}`;
  const queryKey = ["qmaps-owned-place-profile", viewer, place] as const;
  const result = useQuery({
    queryKey,
    queryFn: ({ signal }) => ownedApi<OwnedProfile>(endpoint, "GET", undefined, signal),
    retry: false,
    gcTime: 0,
  });
  const denied = result.error instanceof QmapsRequestError && [401, 403, 409].includes(result.error.status);
  if (result.error instanceof QmapsRequestError && result.error.status === 404) return null;
  if (result.isPending) return <p>Chargement de la fiche à modifier…</p>;
  if (!result.data || denied) return <p role="alert">Impossible de charger le formulaire de modification.</p>;
  return <ProfileEditor key={`${viewer}:${place}`} profile={result.data} refreshing={result.isFetching}
    failedRefresh={result.isError} retry={() => void result.refetch()} save={async changes => {
      const updated = await ownedApi<OwnedProfile>(endpoint, "PUT", changes);
      // A GET started during the save must not replace the freshly saved values.
      await cache.cancelQueries({ queryKey, exact: true });
      cache.setQueryData(queryKey, updated);
      onSave?.(updated);
    }} />;
}
