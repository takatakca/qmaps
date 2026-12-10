\set ON_ERROR_STOP on
begin;

-- Owner-only replacement of the Classic amenities projection. Update only
-- the three structured groups and legacy mirror; preserve every other
-- top-level attributes key, especially qmaps_directory_import provenance.
create function public.qmaps_set_owned_place_amenities_guarded(
  target_place uuid, new_groups jsonb, new_amenities text[],
  expected_groups jsonb, expected_amenities text[]
)
returns table(id uuid, attributes jsonb, amenities text[])
language plpgsql security definer set search_path = '' as $qmaps_amenities$
declare
  viewer uuid := auth.uid();
  saved_groups jsonb;
  saved_amenities text[];
begin
  if viewer is null then raise insufficient_privilege; end if;
  select jsonb_build_object(
      'boolean', CASE WHEN jsonb_typeof(b.attributes->'boolean') = 'object' THEN b.attributes->'boolean' ELSE '{}'::jsonb END,
      'single', CASE WHEN jsonb_typeof(b.attributes->'single') = 'object' THEN b.attributes->'single' ELSE '{}'::jsonb END,
      'multi', CASE WHEN jsonb_typeof(b.attributes->'multi') = 'object' THEN b.attributes->'multi' ELSE '{}'::jsonb END
    ), coalesce(b.amenities, '{}'::text[])
    into saved_groups, saved_amenities
    from public.businesses b
    where b.id = target_place and b.owner_user_id = viewer
    for update;
  if not found then return; end if;
  if saved_groups is distinct from expected_groups or
     saved_amenities is distinct from expected_amenities then
    raise exception 'La fiche a changé depuis sa lecture' using errcode = 'P4090';
  end if;
  if saved_groups is not distinct from new_groups and
     saved_amenities is not distinct from new_amenities then
    return query
      select b.id, b.attributes, coalesce(b.amenities, '{}'::text[])
      from public.businesses b where b.id = target_place;
    return;
  end if;
  return query
    update public.businesses b
      set attributes = (coalesce(b.attributes, '{}'::jsonb) - 'boolean' - 'single' - 'multi') || new_groups,
          amenities = new_amenities
    where b.id = target_place and b.owner_user_id = viewer
    returning b.id, b.attributes, coalesce(b.amenities, '{}'::text[]);
end;
$qmaps_amenities$;
revoke all on function public.qmaps_set_owned_place_amenities_guarded(uuid, jsonb, text[], jsonb, text[]) from public;
grant execute on function public.qmaps_set_owned_place_amenities_guarded(uuid, jsonb, text[], jsonb, text[]) to authenticated;
commit;
