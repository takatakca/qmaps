\set ON_ERROR_STOP on
begin;

-- The public listing ID remains stable. This is content editing, not transfer,
-- verification, geocoding or publication. Do not grant direct table UPDATE.
create or replace function public.qmaps_edit_owned_place_profile(
  target_place uuid, new_name text, new_description text
)
returns table(id uuid, name text, description text)
language plpgsql security definer set search_path = '' as $$
declare viewer uuid := auth.uid();
begin
  if viewer is null then raise insufficient_privilege; end if;
  if new_name is null or char_length(btrim(new_name)) not between 1 and 512
      or btrim(new_name) ~ '[[:cntrl:]]'
      or new_description is null or char_length(btrim(new_description)) > 2000 then
    raise exception 'Profil du commerce invalide' using errcode = '23514';
  end if;
  return query
    update public.businesses b
       set name = btrim(new_name), description = nullif(btrim(new_description), '')
     where b.id = target_place and b.owner_user_id = viewer
     returning b.id, b.name, b.description;
end;
$$;
revoke all on function public.qmaps_edit_owned_place_profile(uuid, text, text) from public;
grant execute on function public.qmaps_edit_owned_place_profile(uuid, text, text) to authenticated;
commit;
