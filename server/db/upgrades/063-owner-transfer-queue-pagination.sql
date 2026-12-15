\set ON_ERROR_STOP on
begin;

create function public.qmaps_pending_owner_transfers_page(after_created_at timestamptz, after_id uuid)
returns table(id uuid, "placeId" uuid, "placeName" text, "currentOwnerId" uuid,
              "requestedOwnerId" uuid, "createdAt" timestamptz, reason text, "approvalAvailable" boolean,
              "cursorTime" text)
language plpgsql stable security definer set search_path='' as $$
declare viewer uuid := auth.uid();
begin
  if viewer is null or public.has_role(viewer,'admin') is not true then raise insufficient_privilege; end if;
  if (after_created_at is null) <> (after_id is null) then raise check_violation; end if;
  return query
    select t.id,b.id,b.name,t.current_owner_user_id,t.requested_owner_user_id,t.created_at,t.reason,
      (b.is_active and b.status in ('open','temporarily_closed','seasonal')
        and b.owner_user_id=t.current_owner_user_id and t.requested_owner_user_id<>viewer
        and not public.qmaps_is_demo_place(b.id,b.name)
        and exists (
          select 1 from auth.users u join qmaps_private.accounts a on a.user_id=u.id
          where u.id=t.requested_owner_user_id and u.deleted_at is null
        )) is true,
      to_char(t.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
    from public.business_owner_transfer_requests t
    join public.businesses b on b.id=t.business_id
    where t.status='pending' and t.current_owner_user_id is not null
      and t.current_owner_user_id<>t.requested_owner_user_id
      and (after_created_at is null or (t.created_at,t.id)>(after_created_at,after_id))
      and not exists (select 1 from qmaps_private.owner_transfer_decisions d where d.transfer_id=t.id)
    order by t.created_at,t.id limit 101;
end;
$$;

revoke all on function public.qmaps_pending_owner_transfers_page(timestamptz,uuid) from public,anon,qmaps_gateway;
grant execute on function public.qmaps_pending_owner_transfers_page(timestamptz,uuid) to authenticated;

-- Older clients still receive the original projection and first 100 requests.
create or replace function public.qmaps_pending_owner_transfers()
returns table(id uuid, "placeId" uuid, "placeName" text, "currentOwnerId" uuid,
              "requestedOwnerId" uuid, "createdAt" timestamptz, reason text, "approvalAvailable" boolean)
language sql stable security definer set search_path='' as $$
  select p.id,p."placeId",p."placeName",p."currentOwnerId",p."requestedOwnerId",p."createdAt",p.reason,p."approvalAvailable"
  from public.qmaps_pending_owner_transfers_page(null,null) p
  order by p."createdAt",p.id limit 100;
$$;

commit;
