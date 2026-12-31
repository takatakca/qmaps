\set ON_ERROR_STOP on
begin;

-- An applicant can still follow their own request after a listing leaves
-- the directory. Without a request, match 066 even on active legacy rows.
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
      and b.status in ('open','temporarily_closed','seasonal')
      and public.qmaps_can_see_publisher(b.owner_user_id)) then return 'none'; end if;
  return 'not_found';
end;
$$;

revoke all on function public.qmaps_place_claim_state(uuid) from public,anon,qmaps_gateway;
grant execute on function public.qmaps_place_claim_state(uuid) to authenticated;
commit;
