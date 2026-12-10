\\set ON_ERROR_STOP on
begin;

-- Date-keyed overrides for the owner's special opening hours. The caller
-- validates/canonicalizes the JSON; this function enforces owner and version
-- under a row lock. jsonb equality is independent of object key order.
create function public.qmaps_set_owned_place_special_hours_guarded(
  target_place uuid, new_special jsonb, expected_special jsonb
)
returns table(id uuid, special_hours jsonb)
language plpgsql security definer set search_path = '' as $qmaps_special_hours$
declare
  viewer uuid := auth.uid();
  saved_special jsonb;
begin
  if viewer is null then raise insufficient_privilege; end if;
  select b.special_hours into saved_special
    from public.businesses b
    where b.id = target_place and b.owner_user_id = viewer
    for update;
  if not found then return; end if;
  if saved_special is distinct from expected_special then
    raise exception 'La fiche a changé depuis sa lecture' using errcode = 'P4090';
  end if;
  if saved_special is not distinct from new_special then
    return query select b.id, b.special_hours from public.businesses b where b.id = target_place;
    return;
  end if;
  return query
    update public.businesses b
      set special_hours = new_special
    where b.id = target_place and b.owner_user_id = viewer
    returning b.id, b.special_hours;
end;
$qmaps_special_hours$;
revoke all on function public.qmaps_set_owned_place_special_hours_guarded(uuid, jsonb, jsonb) from public;
grant execute on function public.qmaps_set_owned_place_special_hours_guarded(uuid, jsonb, jsonb) to authenticated;
commit;
