\set ON_ERROR_STOP on
begin;

-- Preserve the public name verbatim by never updating or revalidating it.
-- A description-only edit still requires the exact owned revision.
create function public.qmaps_edit_owned_place_description_guarded(
  target_place uuid, new_description text, expected_name text, expected_description text
)
returns table(id uuid, name text, description text)
language plpgsql security definer set search_path = '' as $qmaps_description$
declare
  viewer uuid := auth.uid();
  saved_name text;
  saved_description text;
begin
  if viewer is null then raise insufficient_privilege; end if;
  select b.name, b.description
    into saved_name, saved_description
    from public.businesses b
    where b.id = target_place and b.owner_user_id = viewer
    for update;
  if not found then return; end if;
  if saved_name is distinct from expected_name or saved_description is distinct from expected_description then
    raise exception 'La fiche a changé depuis sa lecture' using errcode = 'P4090';
  end if;
  if new_description is not distinct from saved_description then
    return query select target_place, saved_name, saved_description;
    return;
  end if;
  if new_description is null or char_length(btrim(new_description)) > 2000 then
    raise exception 'Profil du commerce invalide' using errcode = '23514';
  end if;
  return query
    update public.businesses b set description = nullif(btrim(new_description), '')
    where b.id = target_place and b.owner_user_id = viewer
    returning b.id, b.name, b.description;
end;
$qmaps_description$;
revoke all on function public.qmaps_edit_owned_place_description_guarded(uuid, text, text, text) from public;
grant execute on function public.qmaps_edit_owned_place_description_guarded(uuid, text, text, text) to authenticated;
commit;
