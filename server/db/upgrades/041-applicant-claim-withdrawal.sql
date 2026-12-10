\set ON_ERROR_STOP on
begin;

-- Respect the existing listing -> request lock order before changing the
-- invariant. A busy database can retry the whole migration without queuing.
lock table public.businesses in row exclusive mode;
lock table public.business_claim_requests in access exclusive mode nowait;
alter table public.business_claim_requests drop constraint qmaps_claim_resolution_reason;
alter table public.business_claim_requests add constraint qmaps_claim_resolution_reason check (
  resolution_reason is null or (
    resolution_reason in ('superseded','withdrawn') and status='rejected'
    and reviewed_by is null and reviewed_at is null and admin_note is null and applicant_rejection_code is null
  )
);

-- Legacy functions keep the existing three stored statuses. New reads can
-- add private withdrawal context without interpreting it as an admin choice.
create function public.qmaps_applicant_claim_withdrawal_context(place_id uuid, request_id uuid)
returns table("claimId" uuid, withdrawn boolean)
language plpgsql stable security definer set search_path='' as $function$
declare applicant uuid := auth.uid();
begin
  if applicant is null or not exists (
    select 1 from qmaps_private.accounts a join auth.users u on u.id=a.user_id
    where a.user_id=applicant and u.deleted_at is null
  ) then raise insufficient_privilege; end if;

  return query
    select case when r.status='pending' and r.resolution_reason is null
      and r.reviewed_by is null and r.reviewed_at is null and r.admin_note is null then r.id end,
      coalesce(r.resolution_reason='withdrawn',false)
    from public.business_claim_requests r
    where r.business_id=place_id and r.user_id=applicant
      and (request_id is null or r.submission_id=request_id)
    order by case r.status when 'approved' then 0 when 'pending' then 1 else 2 end,
      r.created_at desc,r.id desc limit 1;
end;
$function$;

create function public.qmaps_read_place_claim_withdrawal(place_id uuid, claim_id uuid)
returns text language plpgsql stable security definer set search_path='' as $function$
declare applicant uuid := auth.uid();
begin
  if applicant is null or not exists (
    select 1 from qmaps_private.accounts a join auth.users u on u.id=a.user_id
    where a.user_id=applicant and u.deleted_at is null
  ) then raise insufficient_privilege; end if;

  return (
    select coalesce(r.resolution_reason,r.status)
    from public.business_claim_requests r
    where r.id=claim_id and r.business_id=place_id and r.user_id=applicant
  );
end;
$function$;

create function public.qmaps_withdraw_place_claim(place_id uuid, claim_id uuid, confirmed boolean)
returns text language plpgsql security definer set search_path='' as $function$
declare applicant uuid := auth.uid();
begin
  if applicant is null then raise insufficient_privilege; end if;
  perform 1 from auth.users u join qmaps_private.accounts a on a.user_id=u.id
    where u.id=applicant and u.deleted_at is null for key share of u;
  if not found then raise insufficient_privilege; end if;
  if place_id is null or claim_id is null or confirmed is not true then raise check_violation; end if;

  if not exists (select 1 from public.business_claim_requests r
    where r.id=claim_id and r.business_id=place_id and r.user_id=applicant) then return 'not_found'; end if;
  lock table public.businesses in row exclusive mode;
  perform 1 from public.businesses b where b.id=place_id for update;
  if not found then return 'not_found'; end if;

  -- The listing lock serializes with both kinds of admin decisions and a
  -- newer submission. Never modify ownership or any evidence in the row.
  update public.business_claim_requests r set status='rejected',resolution_reason='withdrawn'
  where r.id=claim_id and r.business_id=place_id and r.user_id=applicant and r.status='pending'
    and r.resolution_reason is null and r.reviewed_by is null and r.reviewed_at is null and r.admin_note is null;
  if found then return 'withdrawn'; end if;
  if exists (select 1 from public.business_claim_requests r
    where r.id=claim_id and r.business_id=place_id and r.user_id=applicant) then return 'conflict'; end if;
  return 'not_found';
end;
$function$;

-- Preserve the legacy admin signature and true replay behavior, but a
-- claimant's withdrawal must never satisfy an administrator's rejection.
create or replace function public.qmaps_decide_place_claim(claim_id uuid, decision text, confirmed boolean)
returns text language plpgsql security definer set search_path='' as $function$
declare reviewer uuid := auth.uid(); target_id uuid; applicant uuid; item public.business_claim_requests%rowtype;
  result_status text; initial_reason text;
begin
  if public.has_role(reviewer,'admin') is not true then raise insufficient_privilege; end if;
  if confirmed is not true or decision is null or decision not in ('approve','reject') then raise check_violation; end if;

  select r.business_id,r.user_id,r.resolution_reason into target_id,applicant,initial_reason
    from public.business_claim_requests r where r.id=claim_id;
  if not found then return 'not_found'; end if;
  if initial_reason is not null then return 'conflict'; end if;
  if decision='approve' then
    if reviewer=applicant then raise insufficient_privilege; end if;
    perform 1 from auth.users u join qmaps_private.accounts a on a.user_id=u.id
      where u.id=applicant and u.deleted_at is null for key share of u;
    if not found then return 'conflict'; end if;
  end if;

  lock table public.businesses in row exclusive mode;
  perform 1 from public.businesses b where b.id=target_id for update;
  if not found then return 'not_found'; end if;
  select r.* into item from public.business_claim_requests r
    where r.id=claim_id and r.business_id=target_id and r.user_id=applicant for update;
  if not found then return 'not_found'; end if;
  result_status := case when decision='approve' then 'approved' else 'rejected' end;
  if item.resolution_reason is not null then return 'conflict'; end if;
  if item.status=result_status then return result_status; end if;
  if item.status<>'pending' then return 'conflict'; end if;

  if decision='approve' then
    update public.businesses b set owner_user_id=applicant,is_claimed=true
      where b.id=target_id and b.is_active and b.owner_user_id is null and not b.is_claimed
        and not public.qmaps_is_demo_place(b.id,b.name);
    if not found then return 'conflict'; end if;
  end if;
  update public.business_claim_requests r set status=result_status,reviewed_by=reviewer,reviewed_at=now()
    where r.id=item.id;
  if decision='approve' then
    update public.business_claim_requests r set status='rejected',resolution_reason='superseded'
      where r.business_id=target_id and r.user_id<>applicant and r.status='pending'
        and r.resolution_reason is null and r.reviewed_by is null and r.reviewed_at is null and r.admin_note is null;
  end if;
  return result_status;
end;
$function$;

revoke all on function public.qmaps_applicant_claim_withdrawal_context(uuid,uuid),
  public.qmaps_read_place_claim_withdrawal(uuid,uuid),public.qmaps_withdraw_place_claim(uuid,uuid,boolean)
  from public,anon,qmaps_gateway;
grant execute on function public.qmaps_applicant_claim_withdrawal_context(uuid,uuid),
  public.qmaps_read_place_claim_withdrawal(uuid,uuid),public.qmaps_withdraw_place_claim(uuid,uuid,boolean) to authenticated;
commit;
