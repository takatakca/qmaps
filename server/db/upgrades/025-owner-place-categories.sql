\set ON_ERROR_STOP on
begin;

-- Section « catégories » de la fiche du propriétaire : remplacement ATOMIQUE
-- de l'ensemble des associations business_categories du commerce. Même modèle
-- gardé que 023/024 (verrou de ligne, version attendue comparée comme un
-- ensemble, SECURITY DEFINER, search_path='', EXECUTE limité à authenticated).
--
-- L'overlay de catégories vérifiées par machine (009) n'est jamais touché :
-- il ne s'affiche publiquement que lorsque le commerce n'a aucune ligne dans
-- business_categories, donc poser des catégories le masque et tout retirer le
-- rétablit, automatiquement. Aucune provenance d'import n'est modifiée.
create function public.qmaps_set_owned_place_categories_guarded(
  target_place uuid, new_ids uuid[], expected_ids uuid[]
)
returns table(category_id uuid)
language plpgsql security definer set search_path = '' as $qmaps_categories$
declare
  viewer uuid := auth.uid();
  current_ids uuid[];
  expected_norm uuid[];
  new_norm uuid[];
begin
  if viewer is null then raise insufficient_privilege; end if;
  perform 1 from public.businesses b where b.id = target_place and b.owner_user_id = viewer for update;
  if not found then return; end if;
  select coalesce(array_agg(bc.category_id order by bc.category_id), '{}')
    into current_ids from public.business_categories bc where bc.business_id = target_place;
  select coalesce(array_agg(x order by x), '{}') into expected_norm
    from (select distinct unnest(expected_ids) x) e;
  if current_ids is distinct from expected_norm then
    raise exception 'La fiche a changé depuis sa lecture' using errcode = 'P4090';
  end if;
  select coalesce(array_agg(x order by x), '{}') into new_norm
    from (select distinct unnest(new_ids) x) n;
  -- Chaque catégorie demandée doit exister au catalogue actif.
  if exists (select unnest(new_norm) except select c.id from public.categories c where c.is_active) then
    raise exception 'Catégorie inconnue' using errcode = '23514';
  end if;
  -- Rien ne change : renvoyer l'ensemble enregistré sans écrire.
  if current_ids is not distinct from new_norm then
    return query select bc.category_id from public.business_categories bc
      where bc.business_id = target_place order by bc.category_id;
    return;
  end if;
  -- Remplacement atomique (une seule transaction, aucun état partiel) :
  -- retirer ce qui n'est plus sélectionné, ajouter ce qui manque.
  delete from public.business_categories bc
    where bc.business_id = target_place and not (bc.category_id = any(new_norm));
  insert into public.business_categories (business_id, category_id)
    select target_place, x from unnest(new_norm) x
    on conflict on constraint business_categories_pkey do nothing;
  return query select bc.category_id from public.business_categories bc
    where bc.business_id = target_place order by bc.category_id;
end;
$qmaps_categories$;
revoke all on function public.qmaps_set_owned_place_categories_guarded(uuid, uuid[], uuid[]) from public;
grant execute on function public.qmaps_set_owned_place_categories_guarded(uuid, uuid[], uuid[]) to authenticated;
commit;
