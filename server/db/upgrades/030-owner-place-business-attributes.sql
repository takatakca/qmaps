\set ON_ERROR_STOP on
begin;

-- Owner-only update for the final Classic business attributes section.
-- Preserve legacy values that are not in the current chip catalog by comparing
-- the exact expected snapshot and allowing only those existing unknown values.
create function public.qmaps_set_owned_place_business_attributes_guarded(
  target_place uuid,
  new_payment_methods text[],
  new_languages text[],
  new_accessibility text[],
  expected jsonb
)
returns table(id uuid, payment_methods text[], languages text[], accessibility text[])
language plpgsql security definer set search_path = '' as $qmaps_business_attributes$
declare
  viewer uuid := auth.uid();
  saved jsonb;
begin
  if viewer is null then raise insufficient_privilege; end if;
  select jsonb_build_object(
    'payment_methods', coalesce(b.payment_methods, '{}'::text[]),
    'languages', coalesce(b.languages, '{}'::text[]),
    'accessibility', coalesce(b.accessibility, '{}'::text[])
  ) into saved
  from public.businesses b
  where b.id = target_place and b.owner_user_id = viewer
  for update;
  if not found then return; end if;
  if saved is distinct from expected then
    raise exception 'La fiche a changé depuis sa lecture' using errcode = 'P4090';
  end if;
  if saved = jsonb_build_object(
    'payment_methods', coalesce(to_jsonb(new_payment_methods), '[]'::jsonb),
    'languages', coalesce(to_jsonb(new_languages), '[]'::jsonb),
    'accessibility', coalesce(to_jsonb(new_accessibility), '[]'::jsonb)
  ) then
    return query
      select b.id, coalesce(b.payment_methods, '{}'::text[]),
        coalesce(b.languages, '{}'::text[]), coalesce(b.accessibility, '{}'::text[])
      from public.businesses b where b.id = target_place;
    return;
  end if;
  return query
    update public.businesses b
    set payment_methods = new_payment_methods,
        languages = new_languages,
        accessibility = new_accessibility
    where b.id = target_place and b.owner_user_id = viewer
    returning b.id, coalesce(b.payment_methods, '{}'::text[]),
      coalesce(b.languages, '{}'::text[]), coalesce(b.accessibility, '{}'::text[]);
end;
$qmaps_business_attributes$;
revoke all on function public.qmaps_set_owned_place_business_attributes_guarded(uuid,text[],text[],text[],jsonb) from public;
grant execute on function public.qmaps_set_owned_place_business_attributes_guarded(uuid,text[],text[],text[],jsonb) to authenticated;
commit;
