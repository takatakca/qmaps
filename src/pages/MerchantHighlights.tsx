import { useRef, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import OwnedBusinessPanel from "@/components/merchant/OwnedBusinessPanel";
import { highlights } from "@/lib/profileHighlights";
import { publicContentUrl } from "@/lib/businessContent";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type ProfileUpdate = { logo_url: string | null; profile_highlights: string[] };
type ProfileDraft = {
  baseline: ProfileUpdate;
  logo_url: string;
  profile_highlights: string[];
};

const sameHighlights = (a: string[], b: string[]) =>
  a.length === b.length && a.every((item, index) => item === b[index]);

function ProfileEditor({
  businessId,
  userId,
}: {
  businessId: string;
  userId: string;
}) {
  const key = ["profile-highlights", businessId, userId];
  const cache = useQueryClient();
  const inFlight = useRef(false);
  const result = useQuery({
    queryKey: key,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase
        .from("businesses")
        .select("id,logo_url,profile_highlights")
        .eq("id", businessId)
        .eq("owner_user_id", userId)
        .abortSignal(signal)
        .single();
      if (error) throw error;
      if (data?.id !== businessId || !Array.isArray(data.profile_highlights)) throw new Error("Profil non confirmé");
      return data;
    },
  });
  const [draft, setDraft] = useState<ProfileDraft | null>(null);
  const current = draft ?? {
    logo_url: result.data?.logo_url ?? "",
    profile_highlights: result.data?.profile_highlights ?? [],
  };
  const url = publicContentUrl(current.logo_url.trim());
  const logoEdited = draft !== null && current.logo_url !== (draft.baseline.logo_url ?? "");
  const invalidLogo = logoEdited && !!current.logo_url.trim() && !url;
  const changes: Partial<ProfileUpdate> = {};
  if (draft && logoEdited && url !== draft.baseline.logo_url) changes.logo_url = url;
  if (draft && !sameHighlights(current.profile_highlights, draft.baseline.profile_highlights)) {
    changes.profile_highlights = current.profile_highlights;
  }
  const hasChanges = Object.keys(changes).length > 0;
  function edit(next: Partial<Pick<ProfileDraft, "logo_url" | "profile_highlights">>) {
    const baseline = draft?.baseline ?? result.data;
    if (!inFlight.current && baseline) setDraft({ ...current, ...next, baseline });
  }
  const write = useMutation({
    mutationFn: async ({ update, baseline }: { update: Partial<ProfileUpdate>; baseline: ProfileUpdate }) => {
      await cache.cancelQueries({ queryKey: key, exact: true });
      let query = supabase
        .from("businesses")
        .update(update)
        .eq("owner_user_id", userId)
        .eq("id", businessId);
      if (update.logo_url !== undefined) {
        query = baseline.logo_url === null
          ? query.is("logo_url", null)
          : query.eq("logo_url", baseline.logo_url);
      }
      if (update.profile_highlights !== undefined) {
        // Classic stores only the fixed highlight codes in this text array.
        query = query.filter("profile_highlights", "eq", `{${baseline.profile_highlights.join(",")}}`);
      }
      const { data, error } = await query.select("id,logo_url,profile_highlights").maybeSingle();
      if (error) throw error;
      if (data?.id !== businessId || !Array.isArray(data.profile_highlights)
        || (data.logo_url !== null && typeof data.logo_url !== "string")
        || (update.logo_url !== undefined && data.logo_url !== update.logo_url)
        || (update.profile_highlights !== undefined && !sameHighlights(data.profile_highlights, update.profile_highlights))) {
        throw new Error("Profil non confirmé");
      }
      return data;
    },
    onSuccess: (data) => {
      cache.setQueryData(key, data);
      setDraft(null);
    },
    onSettled: () => { inFlight.current = false; },
  });
  async function useCurrentProfile() {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      const fresh = await result.refetch();
      if (fresh.isSuccess) {
        setDraft(null);
        write.reset();
      }
    } finally {
      inFlight.current = false;
    }
  }
  if (result.isPending) return <p>Chargement…</p>;
  if (result.isError && !result.data)
    return (
      <Button onClick={() => result.refetch()}>
        Recharger les informations
      </Button>
    );
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!draft || !hasChanges || invalidLogo || inFlight.current || write.isPending || result.isFetching) return;
        inFlight.current = true;
        write.mutate({ update: changes, baseline: draft.baseline });
      }}
    >
      <label>
        Adresse HTTPS du logo
        <Input
          type="url"
          maxLength={2048}
          value={current.logo_url}
          disabled={write.isPending || result.isFetching}
          onChange={(e) => edit({ logo_url: e.target.value })}
        />
      </label>
      <fieldset disabled={write.isPending || result.isFetching} className="space-y-2">
        <legend>Points forts de votre commerce (jusqu’à six)</legend>
        {Object.entries(highlights).map(([id, label]) => (
          <label key={id} className="flex gap-2">
            <input
              type="checkbox"
              checked={current.profile_highlights.includes(id)}
              disabled={
                !current.profile_highlights.includes(id) &&
                current.profile_highlights.length >= 6
              }
              onChange={(e) => {
                edit({
                  profile_highlights: e.target.checked
                    ? [...current.profile_highlights, id]
                    : current.profile_highlights.filter((x) => x !== id),
                });
              }}
            />
            {label}
          </label>
        ))}
      </fieldset>
      {write.isError && (
        <div className="space-y-2">
          <p role="alert">Enregistrement impossible. Votre saisie est conservée.</p>
          <Button type="button" variant="outline" disabled={result.isFetching} onClick={useCurrentProfile}>
            Remplacer la saisie par le profil actuel
          </Button>
        </div>
      )}
      {write.isSuccess && !draft && <p role="status">Profil enregistré.</p>}
      <Button
        disabled={!hasChanges || invalidLogo || write.isPending || result.isFetching}
      >
        Enregistrer
      </Button>
      <Link
        className="block underline text-primary"
        to={`/business/${businessId}`}
      >
        Voir ma fiche
      </Link>
    </form>
  );
}
export default function MerchantHighlights() {
  const state = useLocation().state as { merchantLogo?: { ownerId?: unknown; businessId?: unknown } } | null;
  return (
    <OwnedBusinessPanel title="Logo et points forts" target={state?.merchantLogo}>
      {(businessId, userId) => (
        <ProfileEditor businessId={businessId} userId={userId} />
      )}
    </OwnedBusinessPanel>
  );
}
