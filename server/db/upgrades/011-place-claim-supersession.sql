\set ON_ERROR_STOP on
begin;

-- Take only a compatible lock on businesses before claim DDL: the earlier
-- decision function reads the claim before taking its ROW EXCLUSIVE table lock.
-- A stronger write-blocking businesses lock could deadlock with that reader.
lock table public.businesses in row exclusive mode;
-- Do not queue behind an earlier claim reader while another request holds
-- the listing row that reader needs. A busy migration fails before any DDL
-- and can be retried once the competing transaction has finished.
lock table public.business_claim_requests in access exclusive mode nowait;
alter table public.business_claim_requests add column if not exists resolution_reason text;
alter table public.business_claim_requests drop constraint if exists qmaps_claim_resolution_reason;
alter table public.business_claim_requests add constraint qmaps_claim_resolution_reason check (
  resolution_reason is null or (
    resolution_reason='superseded' and status='rejected'
    and reviewed_by is null and reviewed_at is null and admin_note is null
  )
);

-- Reconcile only claims made obsolete by an actual approved claim for the
-- current owner. An assigned owner without that history is not enough.
-- Inspect ownership and the winner together without reversing the row lock order.
update public.business_claim_requests r set status='rejected', resolution_reason='superseded'
from public.businesses b
join qmaps_private.accounts owner_account on owner_account.user_id=b.owner_user_id
join auth.users owner_user on owner_user.id=owner_account.user_id and owner_user.deleted_at is null
where r.business_id=b.id and r.user_id<>b.owner_user_id and r.status='pending'
  and r.resolution_reason is null and r.reviewed_by is null and r.reviewed_at is null and r.admin_note is null
  and b.is_claimed and not public.qmaps_is_demo_place(b.id,b.name)
  and exists (
    select 1 from public.business_claim_requests winner
    where winner.business_id=b.id and winner.user_id=b.owner_user_id and winner.status='approved'
  );

-- Older API images continue to use qmaps_place_claim_status, which reports
-- the stored legacy status ('rejected'). Only the applicant sees the new reason.
create or replace function public.qmaps_place_claim_state(place_id uuid)
returns text language plpgsql stable security definer set search_path='' as $$
declare applicant uuid := auth.uid(); own_status text;
begin
  if applicant is null or not exists (
    select 1 from qmaps_private.accounts a join auth.users u on u.id=a.user_id
    where a.user_id=applicant and u.deleted_at is null
  ) then raise insufficient_privilege; end if;

  select case when r.resolution_reason='superseded' then 'superseded' else r.status end
    into own_status from public.business_claim_requests r
  where r.business_id=place_id and r.user_id=applicant
  order by case r.status when 'approved' then 0 when 'pending' then 1 else 2 end,
    r.created_at desc, r.id desc limit 1;
  if found then return own_status; end if;
  if exists (select 1 from public.businesses b where b.id=place_id and b.is_active
      and public.qmaps_can_see_publisher(b.owner_user_id)) then return 'none'; end if;
  return 'not_found';
end;
$$;

create or replace function public.qmaps_decide_place_claim(claim_id uuid, decision text, confirmed boolean)
returns text language plpgsql security definer set search_path='' as $$
declare reviewer uuid := auth.uid(); target_id uuid; applicant uuid; item public.business_claim_requests%rowtype;
  result_status text; initial_reason text;
begin
  if public.has_role(reviewer,'admin') is not true then raise insufficient_privilege; end if;
  if confirmed is not true or decision is null or decision not in ('approve','reject') then
    raise check_violation;
  end if;

  select r.business_id,r.user_id,r.resolution_reason into target_id,applicant,initial_reason
    from public.business_claim_requests r where r.id=claim_id;
  if not found then return 'not_found'; end if;
  if initial_reason='superseded' then return 'conflict'; end if;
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
  if item.resolution_reason='superseded' then return 'conflict'; end if;
  if item.status=result_status then return result_status; end if;
  if item.status<>'pending' then return 'conflict'; end if;

  if decision='approve' then
    -- A separate administrator confirms offline evidence. The first
    -- legitimate ownership assignment wins and provenance is untouched.
    update public.businesses b set owner_user_id=applicant,is_claimed=true
      where b.id=target_id and b.is_active and b.owner_user_id is null and not b.is_claimed
        and not public.qmaps_is_demo_place(b.id,b.name);
    if not found then return 'conflict'; end if;
  end if;
  update public.business_claim_requests r set
    status=result_status, reviewed_by=reviewer, reviewed_at=now()
    where r.id=item.id;
  if decision='approve' then
    -- All normal pending requests enter through qmaps_submit_place_claim and
    -- carry no decision metadata. Never relabel a manually attributed legacy
    -- record or clear a note. This listing is already locked against submissions
    -- and competing decisions, so the winning assignment and closure commit together.
    update public.business_claim_requests r set
      status='rejected', resolution_reason='superseded'
      where r.business_id=target_id and r.user_id<>applicant and r.status='pending'
        and r.resolution_reason is null
        and r.reviewed_by is null and r.reviewed_at is null and r.admin_note is null;
  end if;
  return result_status;
end;
$$;

revoke all on function public.qmaps_place_claim_state(uuid) from public,anon,qmaps_gateway;
revoke all on function public.qmaps_decide_place_claim(uuid,text,boolean) from public,anon,qmaps_gateway;
grant execute on function public.qmaps_place_claim_state(uuid),
  public.qmaps_decide_place_claim(uuid,text,boolean) to authenticated;
commit;
