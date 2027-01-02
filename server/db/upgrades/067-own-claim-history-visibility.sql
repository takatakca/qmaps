\set ON_ERROR_STOP on
begin;

-- Keep each claim and its cursor even when the listing leaves the directory.
-- A legacy listing may still have is_active=true after its status changes.
create or replace function public.qmaps_own_place_claim_history(after_place uuid)
returns table("placeId" uuid, name text, status text, "createdAt" timestamptz)
language plpgsql stable security definer set search_path='' as $$
declare applicant uuid := auth.uid();
begin
  if applicant is null or not exists (
    select 1 from qmaps_private.accounts a join auth.users u on u.id=a.user_id
    where u.id=applicant and u.deleted_at is null
  ) then raise insufficient_privilege; end if;

  return query
    select latest.business_id,
      case when b.is_active and b.status in ('open','temporarily_closed','seasonal')
        and public.qmaps_can_see_publisher(b.owner_user_id)
        and not public.qmaps_is_demo_place(b.id,b.name)
        then b.name else null end,
      case when latest.resolution_reason='superseded' then 'superseded' else latest.status end,
      latest.created_at
    from (
      select distinct on (r.business_id) r.business_id,r.status,r.resolution_reason,r.created_at
      from public.business_claim_requests r
      where r.user_id=applicant and (after_place is null or r.business_id>after_place)
      order by r.business_id,
        case r.status when 'approved' then 0 when 'pending' then 1 else 2 end,
        r.created_at desc,r.id desc
      limit 21
    ) latest
    join public.businesses b on b.id=latest.business_id
    order by latest.business_id;
end;
$$;

revoke all on function public.qmaps_own_place_claim_history(uuid) from public,anon,qmaps_gateway;
grant execute on function public.qmaps_own_place_claim_history(uuid) to authenticated;
commit;
