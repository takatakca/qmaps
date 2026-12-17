\set ON_ERROR_STOP on
begin;
-- The Classic `collections` and `collection_items` tables are installed by
-- ops/self-host/install.sh and already carry row-level-security policies keyed
-- on auth.uid() (view own-or-public, mutate own). The independent gateway runs
-- as the anon/authenticated roles, so it needs table-level privileges before
-- RLS can let a request through. Grant only what the collections routes use:
-- anonymous and authenticated readers see public-or-owned rows; owners create
-- collections and add or remove their items. Rename/visibility changes and
-- collection deletion have no route yet, so UPDATE and collection DELETE stay
-- ungranted (least privilege).
grant select on public.collections to anon, authenticated;
grant insert on public.collections to authenticated;
grant select on public.collection_items to anon, authenticated;
grant insert, delete on public.collection_items to authenticated;
commit;
