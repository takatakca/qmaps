\set ON_ERROR_STOP on
begin;

-- A private account can recover a link even when the public listing is gone.
-- Keep the state precedence of qmaps_place_claim_state. Existing claim indexes
-- cover the applicant and the exact per-listing history; only one page is projected.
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
      case when b.is_active and public.qmaps_can_see_publisher(b.owner_user_id) then b.name else null end,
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
