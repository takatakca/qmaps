\set ON_ERROR_STOP on
begin;

-- Section « horaires » de la fiche du propriétaire : hours_json structuré
-- (semaine canonisée par la route) et son résumé texte hours. Même modèle
-- gardé que 023/024/025 (verrou de ligne, version attendue, SECURITY DEFINER,
-- search_path='', EXECUTE limité à authenticated). La comparaison de version
-- se fait en jsonb (insensible à l'ordre des clés).
create function public.qmaps_set_owned_place_hours_guarded(
  target_place uuid, new_hours jsonb, new_summary text, expected_hours jsonb
)
returns table(id uuid, hours_json jsonb, hours text)
language plpgsql security definer set search_path = '' as $qmaps_hours$
declare
  viewer uuid := auth.uid();
  saved_hours jsonb;
begin
  if viewer is null then raise insufficient_privilege; end if;
  select b.hours_json into saved_hours
    from public.businesses b
    where b.id = target_place and b.owner_user_id = viewer
    for update;
  if not found then return; end if;
  if saved_hours is distinct from expected_hours then
    raise exception 'La fiche a changé depuis sa lecture' using errcode = 'P4090';
  end if;
  if saved_hours is not distinct from new_hours then
    return query select b.id, b.hours_json, b.hours from public.businesses b where b.id = target_place;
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
