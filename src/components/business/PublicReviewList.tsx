import { useId, useState } from "react";

type PublicReview = {
  id: string;
  rating: number;
  author: string;
  body: string | null;
  owner_reply: string | null;
};

const ratingOptions = [5, 4, 3, 2, 1];
const excerptLength = 200;

function ReviewCard({ review }: { review: PublicReview }) {
  const bodyId = useId();
  const [expanded, setExpanded] = useState(false);
  const body = review.body ?? "";
  const characters = Array.from(body);
  const canExpand = characters.length > excerptLength;

  return <article className="space-y-2 rounded-lg border p-4">
    <p className="font-semibold">{review.author} · {review.rating}/5</p>
    {body && <p id={bodyId} className="whitespace-pre-wrap break-words">
      {canExpand && !expanded ? `${characters.slice(0, excerptLength).join("").trimEnd()}…` : body}
    </p>}
    {canExpand && <button type="button" aria-expanded={expanded} aria-controls={bodyId}
      onClick={() => setExpanded(value => !value)} className="text-sm font-medium text-primary underline">
      {expanded ? "Lire moins" : "Lire plus"}
    </button>}
    {review.owner_reply && <p className="whitespace-pre-wrap break-words border-l-2 pl-3">
      Réponse du commerce · {review.owner_reply}
    </p>}
  </article>;
}

export default function PublicReviewList({ items, readFailed }: { items: PublicReview[]; readFailed: boolean }) {
  const filterId = useId();
  const descriptionId = useId();
  const [rating, setRating] = useState("all");
  if (!items.length) return readFailed ? null : <p>Aucun avis publié.</p>;
  const filtered = rating === "all" ? items : items.filter(review => String(review.rating) === rating);

  return <>
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <label htmlFor={filterId} className="text-sm font-medium">Filtrer les avis par note</label>
      <select id={filterId} aria-describedby={descriptionId} value={rating}
        onChange={event => setRating(event.target.value)} className="rounded-lg border bg-background px-3 py-2 text-sm">
        <option value="all">Toutes les notes</option>
        {ratingOptions.map(score => <option key={score} value={score}>{score} étoile{score === 1 ? "" : "s"}</option>)}
      </select>
      <p id={descriptionId} className="basis-full text-sm text-muted-foreground">
        Le filtre s’applique uniquement aux avis chargés sur cette fiche.
      </p>
    </div>
    {filtered.length === 0
      ? <p role="status">Aucun avis chargé ne correspond à cette note.</p>
      : filtered.map(review => <ReviewCard key={review.id} review={review} />)}
  </>;
}
