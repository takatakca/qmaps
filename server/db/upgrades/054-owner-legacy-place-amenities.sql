\set ON_ERROR_STOP on
begin;

-- A legacy-only listing has an empty structured projection even while the
-- owner can see amenities. Check both representations under the same lock.
create function public.qmaps_set_owned_place_amenities_guarded(
  target_place uuid, new_amenity jsonb, new_amenities text[], expected_amenity jsonb,
  expected_legacy jsonb, editable_legacy text[]
)
returns table(id uuid, attributes jsonb, amenities text[])
language plpgsql security definer set search_path='' as $qmaps_amenities$
declare
  viewer uuid := auth.uid();
  saved jsonb;
  saved_amenity jsonb;
  saved_legacy text[];
  next_legacy text[];
begin
  if viewer is null then raise insufficient_privilege; end if;
  select coalesce(b.attributes,'{}'::jsonb), b.amenities into saved, saved_legacy
    from public.businesses b
    where b.id=target_place and b.owner_user_id=viewer
    for update;
  if not found then return; end if;

  saved_amenity := jsonb_build_object(
    'boolean', case when jsonb_typeof(saved->'boolean')='object' then saved->'boolean' else '{}'::jsonb end,
    'single', case when jsonb_typeof(saved->'single')='object' then saved->'single' else '{}'::jsonb end,
    'multi', case when jsonb_typeof(saved->'multi')='object' then saved->'multi' else '{}'::jsonb end);
  if saved_amenity is distinct from expected_amenity
    or (expected_legacy is not null and coalesce(to_jsonb(saved_legacy),'null'::jsonb) is distinct from expected_legacy) then
    raise exception 'La fiche a changé depuis sa lecture' using errcode='P4090';
  end if;

  -- Values the current editor cannot represent stay in the legacy list.
  next_legacy := new_amenities || array(
    select legacy.value from unnest(saved_legacy) with ordinality legacy(value,position)
    where array_position(editable_legacy,legacy.value) is null order by legacy.position
  );
  if saved_amenity is not distinct from new_amenity
    and coalesce(saved_legacy,'{}'::text[]) is not distinct from next_legacy then
    return query select b.id,b.attributes,b.amenities from public.businesses b where b.id=target_place;
    return;
  end if;

  return query
    update public.businesses b
      set attributes=(saved-'boolean'-'single'-'multi') || new_amenity, amenities=next_legacy
    where b.id=target_place and b.owner_user_id=viewer
    returning b.id,b.attributes,b.amenities;
end;
$qmaps_amenities$;

revoke all on function public.qmaps_set_owned_place_amenities_guarded(uuid,jsonb,text[],jsonb,jsonb,text[])
  from public,anon,qmaps_gateway;
grant execute on function public.qmaps_set_owned_place_amenities_guarded(uuid,jsonb,text[],jsonb,jsonb,text[]) to authenticated;
commit;
