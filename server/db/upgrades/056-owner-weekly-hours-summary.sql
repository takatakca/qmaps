\set ON_ERROR_STOP on
begin;

-- The public text summary is derived from the weekly schedule. A guarded
-- save repairs a stale legacy summary even when the week is unchanged.
create or replace function public.qmaps_set_owned_place_hours_guarded(
  target_place uuid, new_hours jsonb, new_summary text, expected_hours jsonb
)
returns table(id uuid, hours_json jsonb, hours text)
language plpgsql security definer set search_path = '' as $qmaps_hours$
declare
  viewer uuid := auth.uid();
  saved_hours jsonb;
  saved_summary text;
begin
  if viewer is null then raise insufficient_privilege; end if;
  select b.hours_json, b.hours into saved_hours, saved_summary
    from public.businesses b
    where b.id = target_place and b.owner_user_id = viewer
    for update;
  if not found then return; end if;
  if saved_hours is distinct from expected_hours then
    raise exception 'La fiche a changé depuis sa lecture' using errcode = 'P4090';
  end if;
  if (saved_hours, saved_summary) is not distinct from (new_hours, new_summary) then
    return query select target_place, saved_hours, saved_summary;
    return;
  end if;
  return query
    update public.businesses b
      set hours_json = new_hours, hours = new_summary
    where b.id = target_place and b.owner_user_id = viewer
    returning b.id, b.hours_json, b.hours;
end;
$qmaps_hours$;
revoke all on function public.qmaps_set_owned_place_hours_guarded(uuid, jsonb, text, jsonb) from public;
grant execute on function public.qmaps_set_owned_place_hours_guarded(uuid, jsonb, text, jsonb) to authenticated;
commit;
