\set ON_ERROR_STOP on
begin;

-- A creation receipt belongs to its initiating administrator, not to the
-- pending queue. Its snapshot survives a later decision or ownership change.
create table qmaps_private.owner_transfer_initiations (
  request_id uuid primary key,
  transfer_id uuid unique not null references public.business_owner_transfer_requests(id),
  actor_user_id uuid not null,
  business_id uuid not null,
  current_owner_user_id uuid not null,
  requested_owner_user_id uuid not null check (requested_owner_user_id<>current_owner_user_id),
  created_at timestamptz not null,
  reason text check (char_length(reason)<=500)
);
revoke all on qmaps_private.owner_transfer_initiations from public,anon,authenticated,qmaps_gateway;

create function public.qmaps_read_owner_transfer_initiation(target_request uuid)
returns table(id uuid,"requestId" uuid,"placeId" uuid,"currentOwnerId" uuid,
              "requestedOwnerId" uuid,"createdAt" timestamptz,reason text)
language plpgsql stable security definer set search_path='' as $$
declare viewer uuid := auth.uid();
begin
  if viewer is null or public.has_role(viewer,'admin') is not true then raise insufficient_privilege; end if;
  return query
    select i.transfer_id,i.request_id,i.business_id,i.current_owner_user_id,i.requested_owner_user_id,i.created_at,i.reason
    from qmaps_private.owner_transfer_initiations i
    where i.request_id=target_request and i.actor_user_id=viewer;
end;
$$;

create function public.qmaps_create_owner_transfer_initiation(
  target_request uuid,target_business uuid,expected_owner uuid,requested_owner uuid,request_reason text
)
returns table(id uuid,"requestId" uuid,"placeId" uuid,"currentOwnerId" uuid,
              "requestedOwnerId" uuid,"createdAt" timestamptz,reason text)
language plpgsql security definer set search_path='' as $$
declare
  viewer uuid := auth.uid();
  listing public.businesses%rowtype;
  receipt qmaps_private.owner_transfer_initiations%rowtype;
  live_accounts integer;
  request_time timestamptz;
  transfer uuid;
  clean_reason text := nullif(btrim(request_reason),'');
begin
  if viewer is null or public.has_role(viewer,'admin') is not true then raise insufficient_privilege; end if;
  if target_request is null or target_request::text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    or target_business is null or expected_owner is null or requested_owner is null or expected_owner=requested_owner
    or char_length(clean_reason)>500 then raise check_violation; end if;

  -- Serialize creation replays before looking at mutable listing state.
  perform pg_advisory_xact_lock(hashtextextended('qmaps-owner-transfer-initiation:'||target_request::text,0));
  select i.* into receipt from qmaps_private.owner_transfer_initiations i where i.request_id=target_request;
  if found then
    if receipt.actor_user_id<>viewer or receipt.business_id<>target_business
      or receipt.current_owner_user_id<>expected_owner or receipt.requested_owner_user_id<>requested_owner
      or receipt.reason is distinct from clean_reason then
      raise exception using errcode='P4090';
    end if;
  else
    -- Same order as the review and claim paths: accounts before listing,
    -- listing before request. Sorting the two account locks makes reciprocal
    -- requests follow the same order without granting new table privileges.
    perform u.id from auth.users u join qmaps_private.accounts a on a.user_id=u.id
      where u.id in (expected_owner,requested_owner) and u.deleted_at is null order by u.id for share of u;
    get diagnostics live_accounts=row_count;
    if live_accounts<>2 then raise exception using errcode='P4090'; end if;
    lock table public.businesses in row exclusive mode;
    select b.* into listing from public.businesses b where b.id=target_business for update;
    if not found or listing.owner_user_id is distinct from expected_owner or not listing.is_active
      or (listing.status in ('open','temporarily_closed','seasonal')) is not true
      or public.qmaps_is_demo_place(listing.id,listing.name) then
      raise exception using errcode='P4090';
    end if;

    -- Keep existing queue rows untouched. Another ordinary pending transfer
    -- (even stale) must be reviewed rather than quietly duplicated.
    if exists (
      select 1 from public.business_owner_transfer_requests t
      where t.business_id=listing.id and t.status='pending' and t.current_owner_user_id is not null
        and t.current_owner_user_id<>t.requested_owner_user_id
        and not exists (select 1 from qmaps_private.owner_transfer_decisions d where d.transfer_id=t.id)
    ) then raise exception using errcode='P4090'; end if;

    request_time := clock_timestamp();
    insert into public.business_owner_transfer_requests as t (
      business_id,current_owner_user_id,requested_owner_user_id,status,reason,created_at
    ) values (
      listing.id,expected_owner,requested_owner,'pending',clean_reason,request_time
    ) returning t.id into transfer;
    insert into qmaps_private.owner_transfer_initiations (
      request_id,transfer_id,actor_user_id,business_id,current_owner_user_id,requested_owner_user_id,created_at,reason
    ) values (
      target_request,transfer,viewer,listing.id,expected_owner,requested_owner,request_time,clean_reason
    ) returning * into receipt;
  end if;
  return query
    select receipt.transfer_id,receipt.request_id,receipt.business_id,receipt.current_owner_user_id,
      receipt.requested_owner_user_id,receipt.created_at,receipt.reason;
end;
$$;

revoke all on function public.qmaps_read_owner_transfer_initiation(uuid),
  public.qmaps_create_owner_transfer_initiation(uuid,uuid,uuid,uuid,text) from public,anon,qmaps_gateway;
grant execute on function public.qmaps_read_owner_transfer_initiation(uuid),
  public.qmaps_create_owner_transfer_initiation(uuid,uuid,uuid,uuid,text) to authenticated;
commit;
