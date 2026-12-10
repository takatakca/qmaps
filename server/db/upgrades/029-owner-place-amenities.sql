\set ON_ERROR_STOP on
begin;

-- Section « commodités » de la fiche du propriétaire : édite UNIQUEMENT la
-- sous-partie boolean/single/multi d'attributes et met en miroir le tableau
-- hérité amenities. Même modèle gardé que 023–027 (verrou de ligne, version
-- attendue, SECURITY DEFINER, search_path='', EXECUTE limité à authenticated).
--
-- Correction du défaut Classic : la modale remplaçait tout attributes par sa
-- projection, effaçant qmaps_directory_import. Ici la fusion retire seulement
-- boolean/single/multi puis réapplique la nouvelle projection, en conservant
-- toute autre clé (provenance et métadonnées hors périmètre).
create function public.qmaps_set_owned_place_amenities_guarded(
  target_place uuid, new_amenity jsonb, new_amenities text[], expected_amenity jsonb
)
returns table(id uuid, attributes jsonb, amenities text[])
language plpgsql security definer set search_path = '' as $qmaps_amenities$
declare
  viewer uuid := auth.uid();
  saved jsonb;
  saved_amenity jsonb;
begin
  if viewer is null then raise insufficient_privilege; end if;
  select coalesce(b.attributes, '{}'::jsonb) into saved
    from public.businesses b
    where b.id = target_place and b.owner_user_id = viewer
    for update;
  if not found then return; end if;
  saved_amenity := jsonb_build_object(
    'boolean', CASE WHEN jsonb_typeof(saved->'boolean') = 'object' THEN saved->'boolean' ELSE '{}'::jsonb END,
    'single', CASE WHEN jsonb_typeof(saved->'single') = 'object' THEN saved->'single' ELSE '{}'::jsonb END,
    'multi', CASE WHEN jsonb_typeof(saved->'multi') = 'object' THEN saved->'multi' ELSE '{}'::jsonb END);
  if saved_amenity is distinct from expected_amenity then
    raise exception 'La fiche a changé depuis sa lecture' using errcode = 'P4090';
  end if;
  if saved_amenity is not distinct from new_amenity then
    return query select b.id, b.attributes, b.amenities from public.businesses b where b.id = target_place;
    return;
  end if;
  return query
    update public.businesses b
      -- Retire seulement les trois clés de commodités, puis réapplique la
      -- projection : toute autre clé d'attributes (dont qmaps_directory_import)
      -- est conservée verbatim.
      set attributes = (saved - 'boolean' - 'single' - 'multi') || new_amenity,
          amenities = new_amenities
    where b.id = target_place and b.owner_user_id = viewer
    returning b.id, b.attributes, b.amenities;
end;
$qmaps_amenities$;
revoke all on function public.qmaps_set_owned_place_amenities_guarded(uuid, jsonb, text[], jsonb) from public;
grant execute on function public.qmaps_set_owned_place_amenities_guarded(uuid, jsonb, text[], jsonb) to authenticated;
commit;
