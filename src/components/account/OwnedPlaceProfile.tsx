import { useQuery } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ownedApi, QmapsRequestError } from "@/lib/ownedApi";

export type OwnedProfile = { id: string; name: string; description: string | null };

function ProfileEditor({ profile, endpoint, onSave }: {
  profile: OwnedProfile;
  endpoint: string;
  onSave?: (profile: OwnedProfile) => void;
}) {
  const [name, setName] = useState(profile.name);
  const [description, setDescription] = useState(profile.description ?? "");
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !name.trim()) return;
    setBusy(true);
    setStatus(null);
    try {
      const updated = await ownedApi<OwnedProfile>(endpoint, "PUT", {
        name: name.trim(), description: description.trim(),
      });
      setName(updated.name);
      setDescription(updated.description ?? "");
      setStatus({ ok: true, text: "Fiche enregistrée." });
      onSave?.(updated);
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
          onChange={e => setName(e.target.value)} />
      </div>
      <div className="space-y-1">
        <Label htmlFor="owned-profile-description">Description</Label>
        <Textarea id="owned-profile-description" value={description} maxLength={2000} disabled={busy}
          onChange={e => setDescription(e.target.value)} />
      </div>
      <Button type="submit" disabled={busy || !name.trim()}>Enregistrer les modifications</Button>
      {status && <p role={status.ok ? "status" : "alert"}>{status.text}</p>}
    </form>
  );
}

export default function OwnedPlaceProfile({ place, viewer, onSave }: {
  place: string;
  viewer: string;
  onSave?: (profile: OwnedProfile) => void;
}) {
  const endpoint = `places/${encodeURIComponent(place)}/profile?${new URLSearchParams({ account: viewer })}`;
  const result = useQuery({
    queryKey: ["qmaps-owned-place-profile", viewer, place],
    queryFn: () => ownedApi<OwnedProfile>(endpoint),
    retry: false,
    gcTime: 0,
  });
  if (result.error instanceof QmapsRequestError && result.error.status === 404) return null;
  if (result.isPending) return <p>Chargement de la fiche à modifier…</p>;
  if (result.isError) return <p role="alert">Impossible de charger le formulaire de modification.</p>;
  return <ProfileEditor key={`${viewer}:${place}`} profile={result.data} endpoint={endpoint} onSave={onSave} />;
}
