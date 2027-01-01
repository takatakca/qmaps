\set ON_ERROR_STOP on
begin;

-- A single applicant can withdraw several submissions for the same listing.
-- Return the usual private receipt only when both references name one row.
create function public.qmaps_read_place_claim_withdrawal_by_submission(place_id uuid, claim_id uuid, request_id uuid)
returns text language sql stable security definer set search_path='' as $$
  select public.qmaps_read_place_claim_withdrawal($1, $2)
    from public.business_claim_requests r
   where r.id=$2 and r.business_id=$1 and r.user_id=auth.uid() and r.submission_id=$3;
$$;

revoke all on function public.qmaps_read_place_claim_withdrawal_by_submission(uuid,uuid,uuid)
  from public,anon,qmaps_gateway;
grant execute on function public.qmaps_read_place_claim_withdrawal_by_submission(uuid,uuid,uuid)
  to authenticated;
commit;
