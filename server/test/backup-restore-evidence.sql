-- Only for the independent CI stack after both authenticated browser recipes.
BEGIN READ ONLY;
SET LOCAL TIME ZONE 'UTC';

SELECT b.id AS published_place,
  md5(jsonb_build_array(b.id, b.name, b.owner_user_id, c.id, c.reviewed_by, c.reviewed_at, a.publication_terms)::text) AS ownership_fingerprint
FROM public.businesses b
JOIN public.business_claim_requests c ON c.business_id=b.id AND c.user_id=b.owner_user_id
JOIN qmaps_private.accounts a ON a.user_id=b.owner_user_id
JOIN public.user_roles reviewer ON reviewer.user_id=c.reviewed_by AND reviewer.role='admin'
WHERE b.is_active AND b.is_claimed AND c.reviewed_at IS NOT NULL AND c.status='approved'
  AND b.name ~ '^Commerce QMAPS de recette [0-9a-f]{12} — vérifiée$'
  AND a.handle ~ '^qa-applicant-[0-9a-f]{12}$'
  AND a.publication_terms IS NOT NULL AND a.publication_terms <> 'suspended'
\gset

SELECT b.id AS preference_place, client.user_id AS client, observer.user_id AS observer
FROM public.businesses b
CROSS JOIN qmaps_private.accounts client
JOIN qmaps_private.accounts observer ON observer.handle=replace(client.handle,'qa-client-','qa-observer-')
WHERE b.name='Fiche QMAPS de recette' AND client.handle ~ '^qa-client-[0-9a-f]{16}$'
\gset

SET LOCAL ROLE anon;
SELECT count(*) AS public_posts, coalesce(md5(jsonb_agg(to_jsonb(p) ORDER BY p.id)::text), '') AS post_fingerprint
FROM (
  SELECT id, business_id, title, body
  FROM public.business_content
  WHERE business_id=:'published_place'::uuid AND kind='post' AND is_published
    AND title='Actualité de recette — ' || left(:'published_place',8)
    AND body='Première actualité publiée par le propriétaire de la fiche de recette.'
) p
\gset
RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT set_config('qmaps.user_id', :'client', true) AS principal
\gset
SELECT count(*) AS client_rows, count(*) FILTER (WHERE viewed_at IS NOT NULL AND dismissed) AS visited_and_removed,
  coalesce(md5(jsonb_agg(to_jsonb(p) ORDER BY p.user_id)::text), '') AS preference_fingerprint
FROM (
  SELECT user_id, business_id, viewed_at, dismissed
  FROM public.qmaps_directory_preferences WHERE business_id=:'preference_place'::uuid
) p
\gset
SELECT set_config('qmaps.user_id', :'observer', true) AS principal
\gset
SELECT count(*) AS observer_rows
FROM public.qmaps_directory_preferences WHERE business_id=:'preference_place'::uuid
\gset
RESET ROLE;

-- Compare migration names with the numbered files in the checkout.
-- The operator restore verifier separately compares the exact receipt timestamps.
SELECT count(*) AS migration_rows,
  coalesce(md5(string_agg(m.filename, E'\n' ORDER BY m.filename)), '') AS migration_fingerprint
FROM qmaps_private.schema_migrations m
\gset

-- Emit only structural results and fingerprints of synthetic fixtures. Do not
-- export account fields, session tokens, password hashes or archive contents.
SELECT json_build_object(
  'migrationRows', :'migration_rows'::int,
  'migrationFingerprint', :'migration_fingerprint',
  'ownershipFingerprint', :'ownership_fingerprint',
  'publicPosts', :'public_posts'::int,
  'postFingerprint', :'post_fingerprint',
  'clientRows', :'client_rows'::int,
  'visitedAndRemoved', :'visited_and_removed'::int,
  'preferenceFingerprint', :'preference_fingerprint',
  'observerRows', :'observer_rows'::int,
  'privateAccountsProtected', NOT has_any_column_privilege('anon','qmaps_private.accounts','SELECT')
    AND NOT has_any_column_privilege('authenticated','qmaps_private.accounts','SELECT')
);
ROLLBACK;
