\set ON_ERROR_STOP on
begin;

-- Preserve 050's migration receipt on independent databases that already
-- applied it. Narrow the existing ACL without changing Classic RLS policies.
revoke all privileges on public.collections, public.collection_items
  from public, anon, authenticated, qmaps_gateway;

grant select (id, user_id, name, is_public, created_at)
  on public.collections to anon, authenticated;
grant insert (id, user_id, name, is_public)
  on public.collections to authenticated;

grant select (collection_id, business_id, created_at)
  on public.collection_items to anon, authenticated;
grant insert (collection_id, business_id)
  on public.collection_items to authenticated;
-- DELETE has no column-level form. The existing owner-only RLS still applies.
grant delete on public.collection_items to authenticated;

commit;
