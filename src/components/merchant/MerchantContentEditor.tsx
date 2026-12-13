import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import {
  merchantContentKey,
  publicContentUrl,
  type BusinessContent,
  type ContentKind,
} from "@/lib/businessContent";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import OwnedBusinessPanel from "./OwnedBusinessPanel";

type EditorProps = { businessId: string; userId: string; kind: ContentKind; businessActive: boolean };
const pageSize = 10;
const receiptColumns = "id,business_id,kind,title,body,link_url,is_published";
type ContentValues = Pick<BusinessContent, "title" | "body" | "link_url" | "is_published">;
type ContentReceipt = ContentValues & Pick<BusinessContent, "id" | "business_id" | "kind">;
const ambiguousStatus = (status: number) => status === 0 || status === 408 || status >= 500;

function Editor({ businessId, userId, kind, businessActive }: EditorProps) {
  const cache = useQueryClient();
  const key = merchantContentKey(userId, businessId, kind);
  const [page, setPage] = useState(0);
  const [editing, setEditing] = useState<BusinessContent | "new" | null>(null);
  const [savedPublication, setSavedPublication] = useState<boolean | null>(null);
  const notice = savedPublication === null ? "" : !savedPublication ? "Brouillon enregistré."
    : businessActive ? "Publication enregistrée."
      : "Contenu préparé pour la publication. Il n’est pas visible tant que la fiche est inactive.";
  const content = useQuery({
    queryKey: [...key, page],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("business_content")
        .select("*")
        .eq("business_id", businessId)
        .eq("kind", kind)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(page * pageSize, (page + 1) * pageSize);
      if (error) throw error;
      return data;
    },
  });
  const rows = content.data ?? [];
  return (
    <div className="space-y-4">
      {notice && <p role="status">{notice}</p>}
      {content.isPending && <p>Chargement…</p>}
      {content.isError && (
        <div className="space-y-2">
          <p role="alert">Le contenu est indisponible.</p>
          <Button type="button" variant="outline" disabled={content.isFetching}
            onClick={() => void content.refetch()}>
            Réessayer
          </Button>
        </div>
      )}
      {editing ? (
        <ContentForm
          key={editing === "new" ? "new" : editing.id}
          row={editing === "new" ? null : editing}
          businessId={businessId}
          kind={kind}
          businessActive={businessActive}
          canSave={content.isSuccess && !content.isFetching}
          onCancel={(recheckList) => {
            setEditing(null);
            if (recheckList) void cache.invalidateQueries({ queryKey: key });
          }}
          onSaved={(published) => {
            setEditing(null);
            setPage(0);
            setSavedPublication(published);
            // A read failure cannot undo the exact write already confirmed.
            void cache.invalidateQueries({ queryKey: key });
            void cache.invalidateQueries({ queryKey: ["public-content", businessId] });
          }}
        />
      ) : content.isSuccess && (
        <>
          {rows.slice(0, pageSize).map((row) => (
            <article className="rounded-xl border p-4 space-y-2" key={row.id}>
              <p className="text-xs text-muted-foreground">
                {row.is_published ? businessActive ? "Publié" : "Non visible · fiche inactive" : "Brouillon"}
              </p>
              <h2 className="font-semibold">{row.title}</h2>
              <Button
                variant="outline"
                onClick={() => {
                  setSavedPublication(null);
                  setEditing(row);
                }}
              >
                Modifier
              </Button>
            </article>
          ))}
          {(kind === "post" || !rows.length) && (
            <Button
              onClick={() => {
                setSavedPublication(null);
                setEditing("new");
              }}
            >
              {kind === "post" ? "Créer une publication" : "Créer le bouton"}
            </Button>
          )}
          {(page > 0 || rows.length > pageSize) && (
            <div className="flex gap-3">
              <Button
                variant="outline"
                disabled={!page}
                onClick={() => setPage(page - 1)}
              >
                Précédent
              </Button>
              <Button
                variant="outline"
                disabled={rows.length <= pageSize}
                onClick={() => setPage(page + 1)}
              >
                Suivant
              </Button>
            </div>
          )}
          {businessActive && (
            <Link className="block text-primary underline" to={`/business/${businessId}`}>
              Voir la fiche
            </Link>
          )}
        </>
      )}
    </div>
  );
}

function ContentForm({
  row,
  businessId,
  kind,
  businessActive,
  canSave,
  onCancel,
  onSaved,
}: {
  row: BusinessContent | null;
  businessId: string;
  kind: ContentKind;
  businessActive: boolean;
  canSave: boolean;
  onCancel: (recheckList: boolean) => void;
  onSaved: (published: boolean) => void;
}) {
  const [id] = useState(() => row?.id ?? crypto.randomUUID());
  const [title, setTitle] = useState(row?.title ?? "");
  const [body, setBody] = useState(row?.body ?? "");
  const [url, setUrl] = useState(row?.link_url ?? "");
  const [published, setPublished] = useState(row?.is_published ?? false);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [error, setError] = useState("");
  const [unverifiedSave, setUnverifiedSave] = useState<ContentValues | null>(null);
  const [conflicted, setConflicted] = useState(false);
  const verifyAmbiguousSave = kind === "post" || row !== null;
  const readOnly = busy || unverifiedSave !== null;
  function matches(receipt: ContentReceipt | null, values: ContentValues) {
    return receipt?.id === id && receipt.business_id === businessId && receipt.kind === kind
      && receipt.title === values.title && receipt.body === values.body
      && receipt.link_url === values.link_url && receipt.is_published === values.is_published;
  }
  async function readSaveResult(values: ContentValues) {
    setUnverifiedSave(values);
    try {
      const { data, error } = await supabase.from("business_content")
        .select(receiptColumns).eq("id", id).eq("business_id", businessId).eq("kind", kind).maybeSingle();
      if (!error && data === null && kind === "post") {
        if (row) {
          setError("Cette publication n’est plus accessible. Votre saisie est conservée.");
        } else {
          // Retain the draft and its ID. An explicit retry of this insert can
          // still only create one row, even if the previous request finishes later.
          setUnverifiedSave(null);
          setError("Enregistrement non confirmé. Votre saisie est conservée.");
        }
        return;
      }
      if (error || !data || data.id !== id || data.business_id !== businessId || data.kind !== kind
        || typeof data.title !== "string" || typeof data.body !== "string"
        || (data.link_url !== null && typeof data.link_url !== "string") || typeof data.is_published !== "boolean") {
        throw new Error("Lecture du contenu non confirmée");
      }
      setUnverifiedSave(null);
      if (matches(data, values)) onSaved(values.is_published);
      else setError("Enregistrement non confirmé. Votre saisie est conservée.");
    } catch {
      setError(kind === "post"
        ? "Impossible de vérifier l’enregistrement de la publication. Votre saisie est conservée."
        : "Impossible de vérifier l’enregistrement du bouton. Votre saisie est conservée.");
    }
  }
  async function retrySaveRead() {
    if (!unverifiedSave || lock.current) return;
    lock.current = true;
    setBusy(true);
    try { await readSaveResult(unverifiedSave); }
    finally { lock.current = false; setBusy(false); }
  }
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!canSave || lock.current || unverifiedSave || conflicted) return;
    const link = publicContentUrl(url.trim());
    if (
      !title.trim() ||
      (!link && url.trim()) ||
      (kind === "action" && !link)
    ) {
      setError("Vérifiez le titre et l’adresse HTTPS.");
      return;
    }
    const values = {
      title: title.trim(),
      body: body.trim(),
      link_url: link,
      is_published: published,
    };
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const table = supabase.from("business_content");
      const update = row && table.update(values).eq("business_id", businessId).eq("id", id).eq("kind", kind)
        .eq("title", row.title).eq("body", row.body).eq("is_published", row.is_published);
      const result = update
        ? await (row.link_url === null ? update.is("link_url", null) : update.eq("link_url", row.link_url))
          .select(receiptColumns).maybeSingle()
        : await table.insert({ ...values, business_id: businessId, id, kind }).select(receiptColumns).single();
      let receipt = result.data;
      if (row && !result.error && receipt === null) {
        setConflicted(true);
        setError("Le contenu a changé depuis sa lecture. Votre saisie est conservée. Copiez-la au besoin avant de fermer le formulaire et de relire le contenu actuel.");
        return;
      }
      if (result.error) {
        if (verifyAmbiguousSave && ambiguousStatus(result.status)) {
          await readSaveResult(values);
          return;
        }
        // A committed insert can lose its acknowledgement. Only accept the exact persisted draft.
        if (row || result.error.code !== "23505") {
          setError("Enregistrement impossible. Votre saisie est conservée.");
          return;
        }
        const lookup = await table
          .select(receiptColumns)
          .eq("id", id)
          .eq("business_id", businessId)
          .eq("kind", kind)
          .single();
        if (lookup.error) throw lookup.error;
        receipt = lookup.data;
      }
      if (!matches(receipt, values)) {
        if (verifyAmbiguousSave) await readSaveResult(values);
        else setError("Enregistrement non confirmé. Votre saisie est conservée.");
        return;
      }
      onSaved(published);
    } catch {
      if (verifyAmbiguousSave) await readSaveResult(values);
      else setError("Enregistrement impossible. Votre saisie est conservée.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <form onSubmit={save} className="space-y-4" aria-busy={busy}>
      <label className="block">
        {kind === "action" ? "Texte du bouton" : "Titre"}
        <Input
          required
          maxLength={100}
          value={title}
          disabled={readOnly}
          onChange={(e) => setTitle(e.target.value)}
        />
      </label>
      <label className="block">
        Description
        <Textarea
          maxLength={2000}
          value={body}
          disabled={readOnly}
          onChange={(e) => setBody(e.target.value)}
        />
      </label>
      <label className="block">
        {kind === "action" ? "Destination HTTPS" : "Lien HTTPS (facultatif)"}
        <Input
          type="url"
          required={kind === "action"}
          maxLength={2048}
          value={url}
          disabled={readOnly}
          onChange={(e) => setUrl(e.target.value)}
        />
      </label>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={published}
          disabled={readOnly}
          onChange={(e) => setPublished(e.target.checked)}
        />
        {businessActive ? "Publier sur la fiche du commerce" : "Rendre visible une fois la fiche active"}
      </label>
      {error && <p role="alert">{error}</p>}
      <div className="flex gap-3">
        <Button disabled={readOnly || !canSave || conflicted}>
          {busy ? "Enregistrement…" : "Enregistrer"}
        </Button>
        {unverifiedSave && <Button type="button" variant="outline" disabled={busy} onClick={() => void retrySaveRead()}>
          {kind === "post" ? "Relire la publication" : "Relire le bouton"}
        </Button>}
        <Button
          type="button"
          variant="outline"
          disabled={busy || (kind === "post" && row === null && unverifiedSave !== null)}
          onClick={() => onCancel(conflicted || (kind === "post" && row !== null && unverifiedSave !== null))}
        >
          Annuler
        </Button>
      </div>
    </form>
  );
}

export type MerchantContentTarget = { ownerId?: unknown; businessId?: unknown };

export default function MerchantContentEditor({ kind, target }: { kind: ContentKind; target?: MerchantContentTarget }) {
  return (
    <OwnedBusinessPanel
      title={kind === "action" ? "Bouton d’action" : "Publications du commerce"}
      target={target}
    >
      {(businessId, userId, businessActive) => (
        <Editor businessId={businessId} userId={userId} kind={kind} businessActive={businessActive} />
      )}
    </OwnedBusinessPanel>
  );
}
