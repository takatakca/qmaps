\set ON_ERROR_STOP on
begin;

-- Lock and check the actual editable fields before delegating to the existing
-- profile update. Keep the old three-argument entry point for older clients.
create or replace function public.qmaps_edit_owned_place_profile_guarded(
  target_place uuid, new_name text, new_description text, expected_name text, expected_description text
)
returns table(id uuid, name text, description text)
language plpgsql security definer set search_path = '' as $$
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
  return query
    select edited.id, edited.name, edited.description
    from public.qmaps_edit_owned_place_profile(target_place, new_name, new_description) edited;
end;
$$;
revoke all on function public.qmaps_edit_owned_place_profile_guarded(uuid, text, text, text, text) from public;
grant execute on function public.qmaps_edit_owned_place_profile_guarded(uuid, text, text, text, text) to authenticated;
commit;
