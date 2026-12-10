\set ON_ERROR_STOP on
begin;

-- The public feed omits hidden posts, but its absence cannot confirm a
-- particular write. The active owner can read the exact post's status.
create function public.qmaps_read_owned_post(target_place uuid, target_post uuid)
returns table(id uuid, "placeId" uuid, status text)
language sql stable security definer set search_path='' as $$
  select c.id, c.business_id, case when c.is_published then 'published' else 'withdrawn' end
  from public.business_content c
  join public.businesses b on b.id=c.business_id
  join qmaps_private.accounts a on a.user_id=b.owner_user_id
  join auth.users u on u.id=a.user_id and u.deleted_at is null
  where b.id=target_place and b.is_active and b.owner_user_id=auth.uid()
    and c.id=target_post and c.kind='post';
$$;

create function public.qmaps_withdraw_owned_post(target_place uuid, target_post uuid)
returns table(id uuid, "placeId" uuid, status text)
language plpgsql security definer set search_path='' as $$
declare viewer uuid := auth.uid();
begin
  if viewer is null or not exists (
    select 1 from qmaps_private.accounts a join auth.users u on u.id=a.user_id
    where u.id=viewer and u.deleted_at is null
  ) then return; end if;

  -- A concurrent owner transfer or deactivation must complete before we
  -- check the grant, or wait until the withdrawal ends. Other post inserts
  -- can still take the foreign key's key-share lock on this listing.
  perform 1 from public.businesses b
    where b.id=target_place and b.is_active and b.owner_user_id=viewer for share;
  if not found then return; end if;

  -- Never remove the row or release the keyed publication's UUID. The
  -- idempotent publishing route must not revive a withdrawn bulletin.
  update public.business_content c set is_published=false
    where c.id=target_post and c.business_id=target_place and c.kind='post' and c.is_published;

  return query
    select c.id, c.business_id, 'withdrawn'::text from public.business_content c
    where c.id=target_post and c.business_id=target_place and c.kind='post' and not c.is_published;
end;
$$;

revoke all on function public.qmaps_read_owned_post(uuid,uuid), public.qmaps_withdraw_owned_post(uuid,uuid) from public,anon,qmaps_gateway;
grant execute on function public.qmaps_read_owned_post(uuid,uuid), public.qmaps_withdraw_owned_post(uuid,uuid) to authenticated;
commit;
