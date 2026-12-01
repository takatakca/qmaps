import { useEffect, useId, useState } from "react";
import type { BrowserReadCredentials } from "@/lib/browserSession";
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
  const [result, setResult] = useState<Result | null>(null);

  useEffect(() => {
    const request = new AbortController();
    setResult(null);
    loadPublicPlaceSection<unknown>(id, "posts", credentials, request.signal)
      .then(value => {
        if (!request.signal.aborted) setResult({ posts: publicPosts(value) });
      })
      .catch(() => {
        if (!request.signal.aborted) setResult({ unavailable: true });
      });
    return () => request.abort();
  }, [id, credentials]);

  if (!result) return null;
  if ("unavailable" in result) {
    return <p role="status" className="text-sm text-muted-foreground">
      Actualités du commerce indisponibles pour le moment.
    </p>;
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
