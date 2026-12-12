import { useLayoutEffect, useRef, useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { ArrowLeft, X, Search } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import NearbyBusinessPicker from "@/components/business/NearbyBusinessPicker";
import { useNearbyBusinesses } from "@/hooks/useNearbyBusinesses";
import { useToast } from "@/hooks/use-toast";
import { useReviewTrust } from "@/hooks/useReviewTrust";
import BottomNav from "@/components/BottomNav";
import type { BusinessSearchHit } from "@/lib/business";

type ReviewValues = { business_id: string; user_id: string; rating: number; body: string };
type ReviewReceipt = Omit<ReviewValues, "body"> & { id: string; body: string | null };
const receiptColumns = "id,business_id,user_id,rating,body";
const rowId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const unconfirmedNotice = "L’enregistrement de votre avis n’a pas été confirmé. Votre saisie est conservée.";

function isOwnReview(row: unknown, expected: ReviewValues): row is ReviewReceipt {
  if (!row || typeof row !== "object") return false;
  const value = row as Partial<ReviewReceipt>;
  return typeof value.id === "string" && value.id.length === 36 && rowId.test(value.id) &&
    value.business_id === expected.business_id && value.user_id === expected.user_id &&
    typeof value.rating === "number" && Number.isInteger(value.rating) && value.rating >= 1 && value.rating <= 5 &&
    (typeof value.body === "string" || value.body === null);
}

function AddReview() {
  const { user, loading: authLoading } = useAuth();
  if (authLoading) return <p role="status" className="p-4">Chargement…</p>;
  if (!user) return <Navigate replace to="/auth?next=review" />;
  return <ReviewPage key={user.id} userId={user.id} />;
}

function ReviewPage({ userId }: { userId: string }) {
  const navigate = useNavigate();
  const searchRequest = useRef(0);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<BusinessSearchHit[]>([]);
  const { businesses: nearby, loading: nearbyLoading, error: nearbyError, refresh } = useNearbyBusinesses(8);
  const [selectedBusiness, setSelectedBusiness] = useState<BusinessSearchHit | null>(null);

  const search = async (q: string) => {
    const request = ++searchRequest.current;
    setQuery(q);
    if (q.length < 2) { setResults([]); return; }
    const { data } = await supabase.from("businesses").select("id, name, address, image_url").eq("is_active", true).ilike("name", `%${q}%`).limit(10);
    if (request !== searchRequest.current) return;
    setResults(data || []);
  };

  const list = query.length >= 2 ? results : nearby;

  return (
    <div className="min-h-screen bg-background pb-20 max-w-lg mx-auto">
      <div className="sticky top-0 z-20 bg-card border-b border-border flex items-center justify-between px-4 py-3">
        <div className="flex items-center gap-3">
          <button onClick={() => navigate(-1)}><ArrowLeft size={22} className="text-foreground" /></button>
          <h1 className="font-heading text-lg font-bold text-foreground">Ajouter un avis</h1>
        </div>
        <button onClick={() => navigate(-1)}><X size={22} className="text-muted-foreground" /></button>
      </div>

      <div className="px-4 pt-4">
        <div className="relative mb-4">
          <Search size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input placeholder="Chercher un commerce..." value={query} onChange={e => search(e.target.value)} className="pl-10 rounded-xl" />
        </div>

        <h3 className="font-heading font-bold text-foreground mb-3">
          {selectedBusiness ? "Votre avis" : query.length >= 2 ? "Résultats" : "Commerces à proximité"}
        </h3>
        {selectedBusiness ? (
          <ReviewForm key={selectedBusiness.id} business={selectedBusiness} userId={userId} onChange={() => setSelectedBusiness(null)} />
        ) : (
          <>
            <NearbyBusinessPicker businesses={list} loading={nearbyLoading && query.length < 2} error={query.length < 2 ? nearbyError : null} emptyLabel="Aucun commerce trouvé pour le moment." onSelect={setSelectedBusiness} onRefresh={refresh} />
            {list.length === 0 && query.length >= 2 && <p className="text-sm text-muted-foreground py-8 text-center">Aucun résultat</p>}
          </>
        )}
      </div>

      <BottomNav />
    </div>
  );
}

function ReviewForm({ business, userId, onChange }: { business: BusinessSearchHit; userId: string; onChange: () => void }) {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { submitReviewForScoring } = useReviewTrust();
  const [rating, setRating] = useState(0);
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState<ReviewValues | null>(null);
  const [notice, setNotice] = useState("");
  const request = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => request.current?.abort(), []);
  const locked = busy || !!unconfirmed;

  async function resolveReview(readOnly: boolean) {
    if (request.current || (readOnly ? !unconfirmed : !!unconfirmed || rating < 1)) return;
    const expected: ReviewValues = unconfirmed ?? { business_id: business.id, user_id: userId, rating, body };
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    setBusy(true);
    setNotice("");
    try {
      const reviews = supabase.from("reviews");
      let row: unknown;
      if (readOnly) {
        const { data, error, status } = await reviews.select(receiptColumns)
          .eq("business_id", expected.business_id).eq("user_id", expected.user_id).limit(2).abortSignal(signal);
        if (signal.aborted) return;
        if (error || status !== 200 || !Array.isArray(data) || data.length > 1) throw new Error(unconfirmedNotice);
        if (!data.length) {
          setUnconfirmed(null);
          setNotice("Aucun avis n’a été retrouvé pour cette fiche et ce compte. Votre saisie est conservée.");
          return;
        }
        row = data[0];
      } else {
        const { data, error, status } = await reviews.upsert(expected, { onConflict: "business_id,user_id" })
          .select(receiptColumns).abortSignal(signal).maybeSingle();
        if (signal.aborted) return;
        if (error || (status !== 200 && status !== 201)) throw new Error(unconfirmedNotice);
        row = data;
      }
      if (!isOwnReview(row, expected)) throw new Error(unconfirmedNotice);
      if (row.rating !== expected.rating || row.body !== expected.body) {
        if (!readOnly) throw new Error(unconfirmedNotice);
        setUnconfirmed(null);
        setNotice("Les valeurs enregistrées sont différentes. Votre saisie est conservée.");
        return;
      }
      // A matching reread confirms only what is saved, not which submission
      // saved it nor whether it is public. Do not score again after a reread.
      if (!readOnly) void submitReviewForScoring(row.id);
      toast(readOnly ? { title: "Avis enregistré", description: "L’avis enregistré correspond à votre saisie." }
        : { title: "Avis enregistré" });
      navigate(`/business/${business.id}?tab=reviews`);
    } catch {
      if (signal.aborted) return;
      setUnconfirmed(expected);
      setNotice(unconfirmedNotice);
    } finally {
      request.current = null;
      if (!signal.aborted) setBusy(false);
    }
  }

  return (
    <div className="space-y-4 rounded-xl border border-border bg-card p-4">
      <div>
        <p className="text-sm font-semibold text-foreground">{business.name}</p>
        <p className="text-xs text-muted-foreground">{business.address}</p>
      </div>
      <div className="flex gap-2">
        {[1, 2, 3, 4, 5].map((value) => (
          <button type="button" key={value} disabled={locked} onClick={() => setRating(value)}
            className={`h-10 w-10 rounded-full border text-sm font-semibold ${rating >= value ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background text-foreground"}`}>
            {value}
          </button>
        ))}
      </div>
      <Textarea placeholder="Partagez votre expérience..." value={body} disabled={locked} onChange={(e) => setBody(e.target.value)} rows={4} />
      {notice && <p role="alert">{notice}</p>}
      {unconfirmed && <Button type="button" variant="outline" onClick={() => void resolveReview(true)} disabled={busy}>
        {busy ? "Lecture…" : "Relire mon avis"}
      </Button>}
      <div className="flex gap-2">
        <Button type="button" variant="outline" className="flex-1 rounded-full" onClick={onChange} disabled={busy}>Changer</Button>
        <Button type="button" className="flex-1 rounded-full" onClick={() => void resolveReview(false)} disabled={locked || rating < 1}>
          {busy && !unconfirmed ? "Envoi..." : "Publier"}
        </Button>
      </div>
    </div>
  );
}

export default AddReview;
