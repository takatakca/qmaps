\set ON_ERROR_STOP on
begin;

-- The standalone database already installs the Classic request shape. Do
-- not create a second queue or treat a pending claim as a transfer. The
-- independent decision snapshot is append-only through its scoped RPCs.
create table qmaps_private.owner_transfer_decisions (
  transfer_id uuid primary key references public.business_owner_transfer_requests(id),
  business_id uuid not null,
  previous_owner_user_id uuid not null,
  requested_owner_user_id uuid not null check (requested_owner_user_id<>previous_owner_user_id),
  actor_user_id uuid not null,
  status text not null check (status in ('approved','rejected')),
  decided_at timestamptz not null,
  note text check (char_length(note)<=500)
);
revoke all on qmaps_private.owner_transfer_decisions from public,anon,authenticated,qmaps_gateway;

create index qmaps_pending_owner_transfers
  on public.business_owner_transfer_requests(created_at,id)
  where status='pending' and current_owner_user_id is not null
    and current_owner_user_id<>requested_owner_user_id;

create function public.qmaps_pending_owner_transfers()
returns table(id uuid, "placeId" uuid, "placeName" text, "currentOwnerId" uuid,
              "requestedOwnerId" uuid, "createdAt" timestamptz, reason text, "approvalAvailable" boolean)
language plpgsql stable security definer set search_path='' as $$
declare viewer uuid := auth.uid();
begin
  if viewer is null or public.has_role(viewer,'admin') is not true then raise insufficient_privilege; end if;
  return query
    select t.id,b.id,b.name,t.current_owner_user_id,t.requested_owner_user_id,t.created_at,t.reason,
      (b.is_active and b.status in ('open','temporarily_closed','seasonal')
        and b.owner_user_id=t.current_owner_user_id and t.requested_owner_user_id<>viewer
        and not public.qmaps_is_demo_place(b.id,b.name)
        and exists (
          select 1 from auth.users u join qmaps_private.accounts a on a.user_id=u.id
          where u.id=t.requested_owner_user_id and u.deleted_at is null
        )) is true
    from public.business_owner_transfer_requests t
    join public.businesses b on b.id=t.business_id
    where t.status='pending' and t.current_owner_user_id is not null
      and t.current_owner_user_id<>t.requested_owner_user_id
      and not exists (select 1 from qmaps_private.owner_transfer_decisions d where d.transfer_id=t.id)
    order by t.created_at,t.id limit 100;
end;
$$;

create function public.qmaps_read_owner_transfer_decision(target_transfer uuid)
returns table(id uuid, "placeId" uuid, "currentOwnerId" uuid, "requestedOwnerId" uuid,
              status text, "decidedByViewer" boolean, "decidedAt" timestamptz, note text, "attributionConfirmed" boolean)
language plpgsql stable security definer set search_path='' as $$
declare viewer uuid := auth.uid();
begin
  if viewer is null or public.has_role(viewer,'admin') is not true then raise insufficient_privilege; end if;
  return query
    select d.transfer_id,d.business_id,d.previous_owner_user_id,d.requested_owner_user_id,d.status,
      d.actor_user_id=viewer,d.decided_at,d.note,d.status='approved'
    from qmaps_private.owner_transfer_decisions d where d.transfer_id=target_transfer;
  if found then return; end if;

  -- Classic terminal rows, even if present locally, cannot serve as a
  -- standalone receipt. A still-pending GET never asserts a decision.
  return query
    select t.id,t.business_id,t.current_owner_user_id,t.requested_owner_user_id,
      'pending'::text,false,null::timestamptz,null::text,false
    from public.business_owner_transfer_requests t
    join public.businesses b on b.id=t.business_id
    where t.id=target_transfer and t.status='pending'
      and t.current_owner_user_id is not null and t.current_owner_user_id<>t.requested_owner_user_id;
end;
$$;

create function public.qmaps_decide_standalone_owner_transfer(
  target_transfer uuid, expected_business uuid, expected_previous_owner uuid, expected_successor uuid,
  decision text, review_note text
)
returns table(id uuid, "placeId" uuid, "currentOwnerId" uuid, "requestedOwnerId" uuid,
              status text, "decidedByViewer" boolean, "decidedAt" timestamptz, note text, "attributionConfirmed" boolean)
language plpgsql security definer set search_path='' as $$
declare
  viewer uuid := auth.uid();
  item public.business_owner_transfer_requests%rowtype;
  listing public.businesses%rowtype;
  saved qmaps_private.owner_transfer_decisions%rowtype;
begin
  if viewer is null or public.has_role(viewer,'admin') is not true then raise insufficient_privilege; end if;
  if target_transfer is null or expected_business is null or expected_previous_owner is null
    or expected_successor is null or expected_previous_owner=expected_successor
    or decision is null or decision not in ('approved','rejected') or char_length(review_note)>500 then
    raise check_violation;
  end if;
  perform 1 from public.business_owner_transfer_requests t where t.id=target_transfer;
  if not found then return; end if;

  -- Match claim/account closure lock order. An assignment must not commit
  -- to an account being removed. Listing locks precede request locks.
  if decision='approved' then
    if viewer=expected_successor then raise insufficient_privilege; end if;
    perform 1 from auth.users u join qmaps_private.accounts a on a.user_id=u.id
      where u.id=expected_successor and u.deleted_at is null for share of u;
    if not found then raise exception using errcode='P4090'; end if;
  end if;
  lock table public.businesses in row exclusive mode;
  select b.* into listing from public.businesses b where b.id=expected_business for update;
  if not found then raise exception using errcode='P4090'; end if;
  select t.* into item from public.business_owner_transfer_requests t where t.id=target_transfer for update;
  if not found then return; end if;
  if item.status<>'pending' or item.business_id is distinct from listing.id
    or item.current_owner_user_id is distinct from expected_previous_owner
    or item.requested_owner_user_id is distinct from expected_successor
    or exists (select 1 from qmaps_private.owner_transfer_decisions d where d.transfer_id=item.id) then
    raise exception using errcode='P4090';
  end if;

  if decision='approved' then
    if not listing.is_active or (listing.status in ('open','temporarily_closed','seasonal')) is not true
      or listing.owner_user_id is distinct from expected_previous_owner
      or public.qmaps_is_demo_place(listing.id,listing.name) then
      raise exception using errcode='P4090';
    end if;
    update public.businesses b set owner_user_id=expected_successor,is_claimed=true where b.id=listing.id;
  end if;

  insert into qmaps_private.owner_transfer_decisions (
    transfer_id,business_id,previous_owner_user_id,requested_owner_user_id,actor_user_id,status,decided_at,note
  ) values (
    item.id,listing.id,expected_previous_owner,expected_successor,viewer,decision,clock_timestamp(),nullif(btrim(review_note),'')
  ) returning * into saved;
  update public.business_owner_transfer_requests t set status=saved.status,reviewed_by=saved.actor_user_id,
    reviewed_at=saved.decided_at,admin_note=saved.note where t.id=item.id;
  return query select saved.transfer_id,saved.business_id,saved.previous_owner_user_id,saved.requested_owner_user_id,
    saved.status,true,saved.decided_at,saved.note,saved.status='approved';
end;
$$;

revoke all on function public.qmaps_pending_owner_transfers(), public.qmaps_read_owner_transfer_decision(uuid),
  public.qmaps_decide_standalone_owner_transfer(uuid,uuid,uuid,uuid,text,text) from public,anon,qmaps_gateway;
grant execute on function public.qmaps_pending_owner_transfers(), public.qmaps_read_owner_transfer_decision(uuid),
  public.qmaps_decide_standalone_owner_transfer(uuid,uuid,uuid,uuid,text,text) to authenticated;
commit;
