\set ON_ERROR_STOP on
begin;

-- Owner-only update for the public business history. Both fields share one
-- optimistic revision and one row lock so partial updates cannot occur.
create function public.qmaps_set_owned_place_history_guarded(
  target_place uuid, new_founding_year integer, new_business_history text,
  expected_founding_year integer, expected_business_history text
)
returns table(id uuid, founding_year integer, business_history text)
language plpgsql security definer set search_path = '' as $qmaps_history$
declare
  viewer uuid := auth.uid();
  saved_year integer;
  saved_history text;
begin
  if viewer is null then raise insufficient_privilege; end if;
  select b.founding_year, b.business_history into saved_year, saved_history
    from public.businesses b
    where b.id = target_place and b.owner_user_id = viewer
    for update;
  if not found then return; end if;
  if saved_year is distinct from expected_founding_year or
     saved_history is distinct from expected_business_history then
    raise exception 'La fiche a changé depuis sa lecture' using errcode = 'P4090';
  end if;
  if saved_year is not distinct from new_founding_year and
     saved_history is not distinct from new_business_history then
    return query select b.id, b.founding_year::integer AS founding_year, b.business_history::text AS business_history
      from public.businesses b where b.id = target_place;
    return;
  end if;
  return query
    update public.businesses b
      set founding_year = new_founding_year,
          business_history = new_business_history
    where b.id = target_place and b.owner_user_id = viewer
    returning b.id, b.founding_year::integer, b.business_history::text;
end;
$qmaps_history$;
revoke all on function public.qmaps_set_owned_place_history_guarded(uuid, integer, text, integer, text) from public;
grant execute on function public.qmaps_set_owned_place_history_guarded(uuid, integer, text, integer, text) to authenticated;
commit;
