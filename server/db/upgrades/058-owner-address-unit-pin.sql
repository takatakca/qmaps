\set ON_ERROR_STOP on
begin;

-- The editor stores the unit as a comma-delimited suffix. Compare the
-- street entrance without a recognized unit, while guarding and writing
-- the complete address. Arbitrary suffixes still count as a change.
create or replace function public.qmaps_edit_owned_place_address_guarded(
  target_place uuid,
  new_address text, new_city text, new_region text, new_postal text,
  expected_address text, expected_city text, expected_region text, expected_postal text
)
returns table(id uuid, address text, city text, region text, postal_code text, latitude double precision, longitude double precision)
language plpgsql security definer set search_path = '' as $qmaps_address$
declare
  viewer uuid := auth.uid();
  saved_address text; saved_city text; saved_region text; saved_postal text;
  saved_lat double precision; saved_lng double precision;
  new_street text; saved_street text;
  unit_suffix constant text := ', *(?:(?:app|appartement|apt|bureau|local|ste|suite|unit[eé]?)[.]? +#? *|# *)[a-z0-9]+(?:-[a-z0-9]+)*$';
  moved boolean;
begin
  if viewer is null then raise insufficient_privilege; end if;
  select b.address, b.city, b.region, b.postal_code, b.latitude, b.longitude
    into saved_address, saved_city, saved_region, saved_postal, saved_lat, saved_lng
    from public.businesses b
    where b.id = target_place and b.owner_user_id = viewer
    for update;
  if not found then return; end if;
  if saved_address is distinct from expected_address or saved_city is distinct from expected_city
     or saved_region is distinct from expected_region or saved_postal is distinct from expected_postal then
    raise exception 'La fiche a changé depuis sa lecture' using errcode = 'P4090';
  end if;
  -- Rien n'a changé : renvoyer l'état enregistré sans écrire.
  if new_address is not distinct from saved_address and new_city is not distinct from saved_city
     and new_region is not distinct from saved_region and new_postal is not distinct from saved_postal then
    return query select target_place, saved_address, saved_city, saved_region, saved_postal, saved_lat, saved_lng;
    return;
  end if;
  -- Valider uniquement les champs réellement modifiés (les valeurs héritées
  -- resoumises inchangées sont conservées verbatim).
  if new_address is distinct from saved_address and (
    new_address is null or btrim(new_address) = '' or char_length(new_address) > 300 or new_address ~ '[[:cntrl:]]'
  ) then raise exception 'Adresse du commerce invalide' using errcode = '23514'; end if;
  if new_city is distinct from saved_city and (
    new_city is null or btrim(new_city) = '' or char_length(new_city) > 120 or new_city ~ '[[:cntrl:]]'
  ) then raise exception 'Adresse du commerce invalide' using errcode = '23514'; end if;
  if new_region is distinct from saved_region and new_region is not null and (
    char_length(new_region) > 80 or new_region ~ '[[:cntrl:]]'
  ) then raise exception 'Adresse du commerce invalide' using errcode = '23514'; end if;
  if new_postal is distinct from saved_postal and new_postal is not null and (
    char_length(new_postal) > 20 or new_postal ~ '[[:cntrl:]]'
  ) then raise exception 'Adresse du commerce invalide' using errcode = '23514'; end if;

  new_street := normalize(lower(regexp_replace(btrim(coalesce(new_address,'')), '\s+', ' ', 'g')), NFC);
  saved_street := normalize(lower(regexp_replace(btrim(coalesce(saved_address,'')), '\s+', ' ', 'g')), NFC);
  moved :=
    coalesce(nullif(btrim(regexp_replace(new_street, unit_suffix, '')),''),new_street)
      is distinct from coalesce(nullif(btrim(regexp_replace(saved_street, unit_suffix, '')),''),saved_street)
    or normalize(lower(regexp_replace(btrim(coalesce(new_city,'')), '\s+', ' ', 'g')), NFC)
      is distinct from normalize(lower(regexp_replace(btrim(coalesce(saved_city,'')), '\s+', ' ', 'g')), NFC)
    or (case when normalize(lower(regexp_replace(btrim(coalesce(nullif(new_region,''),'Québec')), '\s+', ' ', 'g')), NFC)
              in ('qc','quebec','québec') then 'québec'
         else normalize(lower(regexp_replace(btrim(coalesce(nullif(new_region,''),'Québec')), '\s+', ' ', 'g')), NFC) end)
      is distinct from
       (case when normalize(lower(regexp_replace(btrim(coalesce(nullif(saved_region,''),'Québec')), '\s+', ' ', 'g')), NFC)
              in ('qc','quebec','québec') then 'québec'
         else normalize(lower(regexp_replace(btrim(coalesce(nullif(saved_region,''),'Québec')), '\s+', ' ', 'g')), NFC) end)
    or upper(regexp_replace(coalesce(new_postal,''), '\s+', '', 'g'))
      is distinct from upper(regexp_replace(coalesce(saved_postal,''), '\s+', '', 'g'));

  return query
    update public.businesses b
      set address = new_address, city = new_city, region = new_region, postal_code = new_postal,
          latitude = case when moved then null else b.latitude end,
          longitude = case when moved then null else b.longitude end
    where b.id = target_place and b.owner_user_id = viewer
    returning b.id, b.address, b.city, b.region, b.postal_code, b.latitude, b.longitude;
end;
$qmaps_address$;
revoke all on function public.qmaps_edit_owned_place_address_guarded(uuid, text, text, text, text, text, text, text, text) from public;
grant execute on function public.qmaps_edit_owned_place_address_guarded(uuid, text, text, text, text, text, text, text, text) to authenticated;
commit;
