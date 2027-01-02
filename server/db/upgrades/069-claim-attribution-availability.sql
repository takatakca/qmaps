\set ON_ERROR_STOP on
begin;

-- Match the directory statuses used for new approvals in 066.
-- Preserve the historical decision when a listing leaves the directory.
create or replace function public.qmaps_read_place_claim_decision(claim_id uuid)
returns table(id uuid, status text, "decidedByViewer" boolean, "attributionConfirmed" boolean)
language plpgsql stable security definer set search_path='' as $$
declare viewer uuid := auth.uid();
begin
  if viewer is null or public.has_role(viewer,'admin') is not true then
    raise insufficient_privilege;
  end if;

  return query
    select r.id,
      case when r.resolution_reason='superseded' then 'superseded' else r.status end,
      r.status in ('approved','rejected')
        and r.resolution_reason is distinct from 'superseded'
        and r.reviewed_at is not null
        and coalesce(r.reviewed_by=viewer, false),
      r.status='approved' and exists (
        select 1 from public.businesses b
        join auth.users u on u.id=b.owner_user_id and u.deleted_at is null
        join qmaps_private.accounts a on a.user_id=u.id
        where b.id=r.business_id and b.owner_user_id=r.user_id
          and b.is_claimed and b.is_active and b.status in ('open','temporarily_closed','seasonal')
          and not public.qmaps_is_demo_place(b.id,b.name)
      )
    from public.business_claim_requests r
    where r.id=claim_id;
end;
$$;

revoke all on function public.qmaps_read_place_claim_decision(uuid) from public,anon,qmaps_gateway;
grant execute on function public.qmaps_read_place_claim_decision(uuid) to authenticated;
commit;
