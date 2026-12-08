\set ON_ERROR_STOP on
begin;

-- Section « coordonnées » de la fiche du propriétaire : téléphone et site web.
-- Même modèle que 010/016/020 : verrou de ligne, comparaison exacte de la
-- version attendue avant écriture, préservation verbatim des valeurs héritées
-- resoumises inchangées, même si elles ne satisfont plus les limites actuelles.
-- Une nouvelle valeur intentionnelle est bornée ici en dernier recours; la
-- route HTTP applique la normalisation fine (businessWebsite) avant l'appel.
create function public.qmaps_edit_owned_place_contact_guarded(
  target_place uuid, new_phone text, new_website text, expected_phone text, expected_website text
)
returns table(id uuid, phone text, website text)
language plpgsql security definer set search_path = '' as $qmaps_contact$
declare
  viewer uuid := auth.uid();
  saved_phone text;
  saved_website text;
begin
  if viewer is null then raise insufficient_privilege; end if;
  select b.phone, b.website
    into saved_phone, saved_website
    from public.businesses b
    where b.id = target_place and b.owner_user_id = viewer
    for update;
  if not found then return; end if;
  if saved_phone is distinct from expected_phone or saved_website is distinct from expected_website then
    raise exception 'La fiche a changé depuis sa lecture' using errcode = 'P4090';
  end if;
  if new_phone is not distinct from saved_phone and new_website is not distinct from saved_website then
    return query select target_place, saved_phone, saved_website;
    return;
  end if;
  if new_phone is distinct from saved_phone and new_phone is not null and (
    new_phone = '' or new_phone is distinct from btrim(new_phone) or
    char_length(new_phone) > 40 or new_phone ~ '[[:cntrl:]]'
  ) then
    raise exception 'Coordonnées du commerce invalides' using errcode = '23514';
  end if;
  if new_website is distinct from saved_website and new_website is not null and (
    char_length(new_website) > 2048 or new_website !~ '^https?://[^[:space:][:cntrl:]]+$'
  ) then
    raise exception 'Coordonnées du commerce invalides' using errcode = '23514';
  end if;
  return query
    update public.businesses b
      set phone = new_phone, website = new_website
    where b.id = target_place and b.owner_user_id = viewer
    returning b.id, b.phone, b.website;
end;
$qmaps_contact$;
revoke all on function public.qmaps_edit_owned_place_contact_guarded(uuid, text, text, text, text) from public;
grant execute on function public.qmaps_edit_owned_place_contact_guarded(uuid, text, text, text, text) to authenticated;
commit;
