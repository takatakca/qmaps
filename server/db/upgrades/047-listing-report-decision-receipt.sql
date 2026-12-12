\set ON_ERROR_STOP on
begin;

-- Existing report status/reviewer data does not identify an explicit native
-- action. Only decisions made by the guarded routine below get a receipt.
create table qmaps_private.listing_report_receipts (
  report_id uuid not null references public.reports(id) on delete cascade,
  reviewer_id uuid not null references auth.users(id) on delete cascade,
  decision text not null check (decision in ('dismiss','hide')),
  reviewed_at timestamptz not null,
  primary key (report_id,reviewed_at)
);
revoke all on table qmaps_private.listing_report_receipts from public,anon,authenticated,qmaps_gateway;

create or replace function public.qmaps_moderate_listing(report_id uuid, decision text)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  item public.reports%rowtype;
  reviewer uuid:=auth.uid();
  decided_at timestamptz;
begin
  if public.has_role(reviewer,'admin') is not true then raise insufficient_privilege; end if;
  if decision is null or decision not in ('dismiss','hide') then raise invalid_parameter_value; end if;
  select * into item from public.reports where id=report_id and status in ('open','reviewing')
    and target_type in ('business','user') for update;
  if not found then return false; end if;
  if decision='hide' then
    if item.target_type='business' then update public.businesses set is_active=false where id=item.target_id;
    else
      if public.has_role(item.target_id,'admin') then raise insufficient_privilege; end if;
      update public.businesses set is_active=false where owner_user_id=item.target_id;
      update qmaps_private.accounts set publication_terms='suspended' where user_id=item.target_id;
    end if;
  end if;
  -- A reopened report gets a new episode. The report lock also orders writes
  -- when two decisions would otherwise share a timestamp.
  select greatest(clock_timestamp(),max(r.reviewed_at)+interval '1 microsecond') into decided_at
    from qmaps_private.listing_report_receipts r where r.report_id=item.id;
  update public.reports set status=case when decision='hide' then 'resolved' else 'dismissed' end,
    reviewed_at=decided_at,reviewed_by=reviewer where id=item.id;
  insert into qmaps_private.listing_report_receipts(report_id,reviewer_id,decision,reviewed_at)
    values(item.id,reviewer,decision,decided_at);
  return true;
end;
$$;

create function public.qmaps_read_listing_report_receipt(target_report uuid)
returns table(account uuid,"reportId" uuid,decision text,"reviewedAt" timestamptz)
language plpgsql stable security definer set search_path='' as $$
declare viewer uuid:=auth.uid();
begin
  if public.has_role(viewer,'admin') is not true then raise insufficient_privilege; end if;
  return query select r.reviewer_id,r.report_id,r.decision,r.reviewed_at
    from qmaps_private.listing_report_receipts r join public.reports q on q.id=r.report_id
      and q.reviewed_by=r.reviewer_id and q.reviewed_at=r.reviewed_at
      and q.status=case r.decision when 'hide' then 'resolved' else 'dismissed' end
    where r.report_id=target_report and r.reviewer_id=viewer;
end;
$$;

revoke all on function public.qmaps_moderate_listing(uuid,text),public.qmaps_read_listing_report_receipt(uuid)
  from public,anon,qmaps_gateway;
grant execute on function public.qmaps_moderate_listing(uuid,text),public.qmaps_read_listing_report_receipt(uuid) to authenticated;
commit;
