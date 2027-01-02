\set ON_ERROR_STOP on
begin;

-- Hash the projection used for consent before pg converts timestamps to
-- JavaScript dates. The microseconds and a null reason must survive.
create function public.qmaps_owner_transfer_review_version(
  transfer_id uuid, place_id uuid, current_owner uuid, successor uuid,
  place_name text, request_reason text, requested_at timestamptz, available boolean
)
returns text language sql stable set search_path='' as $$
  select encode(sha256(convert_to(jsonb_build_array(
    transfer_id, place_id, current_owner, successor, place_name, request_reason,
    extract(epoch from requested_at), available
  )::text, 'UTF8')), 'hex');
$$;

-- Keep 035 callable by the previous API during rollback. Hold the same
-- account, listing and request locks across comparison and decision.
create function public.qmaps_decide_reviewed_owner_transfer(
  target_transfer uuid, expected_business uuid, expected_previous_owner uuid, expected_successor uuid,
  decision text, review_note text, expected_version text
)
returns table(id uuid, "placeId" uuid, "currentOwnerId" uuid, "requestedOwnerId" uuid,
              status text, "decidedByViewer" boolean, "decidedAt" timestamptz, note text, "attributionConfirmed" boolean)
language plpgsql security definer set search_path='' as $$
declare
  viewer uuid := auth.uid();
  item public.business_owner_transfer_requests%rowtype;
  listing public.businesses%rowtype;
  live_successor boolean;
  available boolean;
begin
  if viewer is null or public.has_role(viewer,'admin') is not true then raise insufficient_privilege; end if;
  if decision='approved' and viewer=expected_successor then raise insufficient_privilege; end if;
  perform 1 from public.business_owner_transfer_requests t where t.id=target_transfer;
  if not found then return; end if;

  perform 1 from auth.users u join qmaps_private.accounts a on a.user_id=u.id
    where u.id=expected_successor and u.deleted_at is null for share of u;
  live_successor := found;
  lock table public.businesses in row exclusive mode;
  select b.* into listing from public.businesses b where b.id=expected_business for update;
  if not found then raise exception using errcode='P4090'; end if;
  select t.* into item from public.business_owner_transfer_requests t where t.id=target_transfer for update;
  if not found then return; end if;

  -- Match the viewer-specific eligibility in 063, including on rejections.
  available := (listing.is_active and listing.status in ('open','temporarily_closed','seasonal')
    and listing.owner_user_id=item.current_owner_user_id and item.requested_owner_user_id<>viewer
    and not public.qmaps_is_demo_place(listing.id,listing.name) and live_successor) is true;
  if item.business_id is distinct from listing.id or item.current_owner_user_id is distinct from expected_previous_owner
    or item.requested_owner_user_id is distinct from expected_successor
    or expected_version is distinct from public.qmaps_owner_transfer_review_version(
      item.id, listing.id, item.current_owner_user_id, item.requested_owner_user_id,
      listing.name, item.reason, item.created_at, available
    ) then raise exception using errcode='P4090'; end if;
  return query select * from public.qmaps_decide_standalone_owner_transfer(
    target_transfer, expected_business, expected_previous_owner, expected_successor, decision, review_note
  );
end;
$$;

revoke all on function public.qmaps_owner_transfer_review_version(uuid,uuid,uuid,uuid,text,text,timestamptz,boolean),
  public.qmaps_decide_reviewed_owner_transfer(uuid,uuid,uuid,uuid,text,text,text) from public,anon,qmaps_gateway;
grant execute on function public.qmaps_owner_transfer_review_version(uuid,uuid,uuid,uuid,text,text,timestamptz,boolean),
  public.qmaps_decide_reviewed_owner_transfer(uuid,uuid,uuid,uuid,text,text,text) to authenticated;
commit;
