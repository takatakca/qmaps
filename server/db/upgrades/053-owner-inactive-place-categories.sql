\set ON_ERROR_STOP on
begin;

-- A category can be deactivated without removing existing listings' links.
-- Only a new association requires an active category. Keep the ownership
-- check, exact set revision and atomic replacement from migration 025.
create or replace function public.qmaps_set_owned_place_categories_guarded(
  target_place uuid, new_ids uuid[], expected_ids uuid[]
)
returns table(category_id uuid)
language plpgsql security definer set search_path = '' as $qmaps_categories$
declare
  viewer uuid := auth.uid();
  current_ids uuid[];
  expected_norm uuid[];
  new_norm uuid[];
  added_ids uuid[];
  active_count bigint;
begin
  if viewer is null then raise insufficient_privilege; end if;
  perform 1 from public.businesses b where b.id = target_place and b.owner_user_id = viewer for update;
  if not found then return; end if;
  select coalesce(array_agg(bc.category_id order by bc.category_id), '{}')
    into current_ids from public.business_categories bc where bc.business_id = target_place;
  select coalesce(array_agg(x order by x), '{}') into expected_norm
    from (select distinct unnest(expected_ids) x) e;
  if current_ids is distinct from expected_norm then
    raise exception 'La fiche a changé depuis sa lecture' using errcode = 'P4090';
  end if;
  select coalesce(array_agg(x order by x), '{}') into new_norm
    from (select distinct unnest(new_ids) x) n;

  select coalesce(array_agg(id), '{}') into added_ids
    from (select unnest(new_norm) except select unnest(current_ids)) added(id);
  -- Keep the new catalogue entries active through the link insertion. A
  -- concurrent category deactivation takes a conflicting row lock.
  perform 1 from public.categories c where c.id = any(added_ids) and c.is_active order by c.id for share;
  get diagnostics active_count = row_count;
  if active_count <> cardinality(added_ids) then
    raise exception 'Catégorie inconnue' using errcode = '23514';
  end if;

  if current_ids is distinct from new_norm then
    delete from public.business_categories bc
      where bc.business_id = target_place and not (bc.category_id = any(new_norm));
    insert into public.business_categories (business_id, category_id)
      select target_place, x from unnest(added_ids) x
      on conflict on constraint business_categories_pkey do nothing;
  end if;
  return query select bc.category_id from public.business_categories bc
    where bc.business_id = target_place order by bc.category_id;
end;
$qmaps_categories$;

commit;
