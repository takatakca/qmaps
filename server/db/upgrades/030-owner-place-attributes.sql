\set ON_ERROR_STOP on
begin;

-- Section « attributs » de la fiche du propriétaire (dernière des neuf modales
-- Classic) : modes de paiement, langues parlées, accessibilité, dans les
-- colonnes text[] dédiées. Même modèle gardé que 023–029 (verrou de ligne,
-- version attendue comparée comme des ENSEMBLES insensibles à l'ordre,
-- SECURITY DEFINER, search_path='', EXECUTE limité à authenticated).
-- Normalise un text[] en ensemble trié dédoublonné (null traité comme vide),
-- pour comparer des listes sans tenir compte de l'ordre ni des doublons.
create or replace function public.qmaps_text_set(arr text[])
returns text[] language sql immutable set search_path = '' as $qmaps_set$
  select coalesce(array_agg(x order by x), '{}') from (select distinct unnest(coalesce(arr, '{}')) x) s;
$qmaps_set$;

create function public.qmaps_set_owned_place_attributes_guarded(
  target_place uuid,
  new_payments text[], new_languages text[], new_accessibility text[],
  expected_payments text[], expected_languages text[], expected_accessibility text[]
)
returns table(id uuid, payment_methods text[], languages text[], accessibility text[])
language plpgsql security definer set search_path = '' as $qmaps_attrs$
declare
  viewer uuid := auth.uid();
  saved_payments text[]; saved_languages text[]; saved_accessibility text[];
begin
  if viewer is null then raise insufficient_privilege; end if;
  select b.payment_methods, b.languages, b.accessibility
    into saved_payments, saved_languages, saved_accessibility
    from public.businesses b
    where b.id = target_place and b.owner_user_id = viewer
    for update;
  if not found then return; end if;
  -- Comparaison d'ensemble (trié, dédoublonné) pour la version attendue.
  if public.qmaps_text_set(saved_payments) is distinct from public.qmaps_text_set(expected_payments)
     or public.qmaps_text_set(saved_languages) is distinct from public.qmaps_text_set(expected_languages)
     or public.qmaps_text_set(saved_accessibility) is distinct from public.qmaps_text_set(expected_accessibility) then
    raise exception 'La fiche a changé depuis sa lecture' using errcode = 'P4090';
  end if;
  if public.qmaps_text_set(saved_payments) is not distinct from public.qmaps_text_set(new_payments)
     and public.qmaps_text_set(saved_languages) is not distinct from public.qmaps_text_set(new_languages)
     and public.qmaps_text_set(saved_accessibility) is not distinct from public.qmaps_text_set(new_accessibility) then
    return query select b.id, b.payment_methods, b.languages, b.accessibility
      from public.businesses b where b.id = target_place;
    return;
  end if;
  return query
    update public.businesses b
      set payment_methods = new_payments, languages = new_languages, accessibility = new_accessibility
    where b.id = target_place and b.owner_user_id = viewer
    returning b.id, b.payment_methods, b.languages, b.accessibility;
end;
$qmaps_attrs$;
revoke all on function public.qmaps_set_owned_place_attributes_guarded(uuid, text[], text[], text[], text[], text[], text[]) from public;
grant execute on function public.qmaps_set_owned_place_attributes_guarded(uuid, text[], text[], text[], text[], text[], text[]) to authenticated;
commit;
