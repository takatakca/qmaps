\set ON_ERROR_STOP on
begin;

-- This finite applicant-facing field is distinct from the reviewer's private
-- note and from an automatic supersession. Do not backfill legacy decisions.
alter table public.business_claim_requests add column applicant_rejection_code text;
alter table public.business_claim_requests add constraint qmaps_applicant_claim_rejection_code check (
  applicant_rejection_code is null or (
    applicant_rejection_code in ('relationship_evidence_missing','contact_unverified','business_mismatch')
    and status='rejected' and resolution_reason is null and reviewed_by is not null and reviewed_at is not null
  )
);

create function public.qmaps_reject_place_claim_with_code(claim_id uuid, requested_code text)
returns table(status text, rejection_code text)
language plpgsql security definer set search_path='' as $$
declare reviewer uuid := auth.uid(); target_place uuid; item public.business_claim_requests%rowtype;
begin
  if reviewer is null or public.has_role(reviewer,'admin') is not true then raise insufficient_privilege; end if;
  if requested_code is null
    or requested_code not in ('relationship_evidence_missing','contact_unverified','business_mismatch') then
    raise check_violation;
  end if;

  select r.business_id into target_place from public.business_claim_requests r where r.id=claim_id;
  if not found then return query select 'not_found'::text,null::text; return; end if;
  -- Preserve the ordinary claim decision/import lock order.
  lock table public.businesses in row exclusive mode;
  perform 1 from public.businesses b where b.id=target_place for update;
  if not found then return query select 'not_found'::text,null::text; return; end if;
  select r.* into item from public.business_claim_requests r
    where r.id=claim_id and r.business_id=target_place for update;
  if not found then return query select 'not_found'::text,null::text; return; end if;
  if item.status<>'pending' then
    -- A replay can only confirm this exact earlier decision. It cannot
    -- backfill a legacy rejection or change another reviewer's reason.
    if item.status='rejected' and item.resolution_reason is null and item.reviewed_by=reviewer
      and item.applicant_rejection_code=requested_code then
      return query select item.status,item.applicant_rejection_code;
    else
      return query select 'conflict'::text,null::text;
    end if;
    return;
  end if;

  return query
    update public.business_claim_requests r set status='rejected',reviewed_by=reviewer,reviewed_at=now(),
      applicant_rejection_code=requested_code where r.id=item.id returning r.status,r.applicant_rejection_code;
end;
$$;

create function public.qmaps_applicant_claim_rejection_code(place_id uuid, request_id uuid)
returns text language plpgsql stable security definer set search_path='' as $$
declare applicant uuid := auth.uid();
begin
  if applicant is null or not exists (
    select 1 from qmaps_private.accounts a join auth.users u on u.id=a.user_id
    where a.user_id=applicant and u.deleted_at is null
  ) then raise insufficient_privilege; end if;
  -- When no exact submission is specified, mirror the effective claim
  -- selected by qmaps_place_claim_state. Never carry a stale code onto a
  -- newer pending/approved claim or a superseded receipt.
  return (
    select r.applicant_rejection_code
    from public.business_claim_requests r
    where r.business_id=place_id and r.user_id=applicant
      and (request_id is null or r.submission_id=request_id)
    order by case r.status when 'approved' then 0 when 'pending' then 1 else 2 end,
      r.created_at desc,r.id desc limit 1
  );
end;
$$;

create function public.qmaps_admin_claim_rejection_code(claim_id uuid)
returns text language plpgsql stable security definer set search_path='' as $$
declare reviewer uuid := auth.uid();
begin
  if reviewer is null or public.has_role(reviewer,'admin') is not true then raise insufficient_privilege; end if;
  return (select r.applicant_rejection_code from public.business_claim_requests r where r.id=claim_id);
end;
$$;

revoke all on function public.qmaps_reject_place_claim_with_code(uuid,text),
  public.qmaps_applicant_claim_rejection_code(uuid,uuid),public.qmaps_admin_claim_rejection_code(uuid)
  from public,anon,qmaps_gateway;
grant execute on function public.qmaps_reject_place_claim_with_code(uuid,text),
  public.qmaps_applicant_claim_rejection_code(uuid,uuid),public.qmaps_admin_claim_rejection_code(uuid)
  to authenticated;
commit;
