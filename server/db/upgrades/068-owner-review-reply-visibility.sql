\set ON_ERROR_STOP on
begin;

-- A reply editor may outlive a transfer or a change in review visibility.
-- Lock the listing before the review, in the same order as ownership changes.
create or replace function public.qmaps_publish_owner_reply(place_id uuid, review_id uuid, response text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  perform 1 from public.businesses b
    where b.id=place_id and b.owner_user_id=auth.uid() and b.is_active
    for share;
  if not found then
    raise exception 'Accès propriétaire requis' using errcode='42501';
  end if;
  if response is null or length(trim(response)) not between 1 and 2000 then
    raise exception 'Réponse invalide' using errcode='23514';
  end if;
  update public.reviews r set owner_reply=trim(response),owner_replied_at=now()
    where r.id=review_id and r.business_id=place_id and r.moderation_status in ('visible','trusted')
      and public.qmaps_can_see_publisher(r.user_id);
  return found;
end;
$$;
revoke all on function public.qmaps_publish_owner_reply(uuid,uuid,text) from public;
grant execute on function public.qmaps_publish_owner_reply(uuid,uuid,text) to authenticated;
commit;
