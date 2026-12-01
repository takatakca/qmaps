import { useEffect, useId, useState } from "react";
import type { BrowserReadCredentials } from "@/lib/browserSession";
import { Button } from "@/components/ui/button";
import { publicContentUrl } from "@/lib/businessContent";
import { loadPublicPlaceSection } from "@/lib/ownedApi";

interface PublicPost {
  id: string;
  title: string;
  body: string;
  link: string | null;
}

type Result = { posts: PublicPost[] } | { unavailable: true };

function publicPosts(value: unknown): PublicPost[] {
  if (!Array.isArray(value)) throw new Error("Invalid public posts response");
  const seen = new Set<string>();
  return value.map((row: unknown) => {
    if (typeof row !== "object" || row === null || Array.isArray(row)) {
      throw new Error("Invalid public post");
    }
    const { id, title, body, link_url } = row as Record<string, unknown>;
    if (typeof id !== "string" || !id || seen.has(id)
      || typeof title !== "string" || typeof body !== "string") {
      throw new Error("Invalid public post");
    }
    seen.add(id);
    return { id, title, body, link: publicContentUrl(typeof link_url === "string" ? link_url : null) };
  });
}

export default function PublicPlacePosts({ id, credentials }: {
  id: string;
  credentials: BrowserReadCredentials;
}) {
  const heading = useId();
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<{
    id: string; credentials: BrowserReadCredentials; attempt: number; result: Result;
  } | null>(null);
  const result = loaded?.id === id && loaded.credentials === credentials && loaded.attempt === attempt
    ? loaded.result : null;

  useEffect(() => {
    const request = new AbortController();
    const commit = (result: Result) => {
      if (!request.signal.aborted) setLoaded({ id, credentials, attempt, result });
    };
    loadPublicPlaceSection<unknown>(id, "posts", credentials, request.signal)
      .then(value => commit({ posts: publicPosts(value) }))
      .catch(() => commit({ unavailable: true }));
    return () => request.abort();
  }, [id, credentials, attempt]);

  if (!result) return null;
  if ("unavailable" in result) {
    return <div className="space-y-2">
      <p role="status" className="text-sm text-muted-foreground">Actualités du commerce indisponibles pour le moment.</p>
      <Button type="button" size="sm" variant="outline" onClick={() => setAttempt(value => value + 1)}>
        Réessayer les actualités
      </Button>
    </div>;
  }
  if (result.posts.length === 0) return null;

  return <section className="space-y-3" aria-labelledby={heading}>
    <h2 id={heading} className="text-lg font-semibold">Actualités du commerce</h2>
    {result.posts.map(post => (
      <article key={post.id} className="space-y-1 rounded-lg border p-4">
        <h3 className="font-semibold break-words">{post.title}</h3>
        <p className="whitespace-pre-wrap break-words">{post.body}</p>
        {post.link && (
          <a className="text-primary underline" href={post.link} target="_blank" rel="noopener noreferrer">
            En savoir plus
          </a>
        )}
      </article>
    ))}
  </section>;
}
