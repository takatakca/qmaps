\set ON_ERROR_STOP on
begin;

-- A claimant can check a known submission without replaying the POST. A
-- listing becoming private, inactive or owned does not erase that receipt.
create function public.qmaps_read_place_claim_submission(place_id uuid, request_id uuid)
returns text language plpgsql stable security definer set search_path='' as $$
declare applicant uuid := auth.uid();
begin
  if applicant is null or not exists (
    select 1 from qmaps_private.accounts a join auth.users u on u.id=a.user_id
    where u.id=applicant and u.deleted_at is null
  ) then raise insufficient_privilege; end if;

  return (
    select case when r.resolution_reason='superseded' then 'superseded' else r.status end
    from public.business_claim_requests r
    where r.business_id=place_id and r.user_id=applicant and r.submission_id=request_id
  );
end;
$$;

revoke all on function public.qmaps_read_place_claim_submission(uuid,uuid) from public,anon,qmaps_gateway;
grant execute on function public.qmaps_read_place_claim_submission(uuid,uuid) to authenticated;
commit;
