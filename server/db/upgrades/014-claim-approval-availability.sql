\set ON_ERROR_STOP on
begin;

-- This read is advisory. Only the existing decision function may approve a
-- claim, under its listing and claim locks. Keep the old queue for old images.
create or replace function public.qmaps_pending_place_claims_with_availability()
returns table(id uuid, "placeId" uuid, "placeName" text, "contactName" text, email text,
              message text, "createdAt" timestamptz, "approvalAvailable" boolean)
language plpgsql stable security definer set search_path='' as $$
declare reviewer uuid := auth.uid();
begin
  if reviewer is null or public.has_role(reviewer,'admin') is not true then raise insufficient_privilege; end if;
  return query
    select r.id, b.id, b.name, r.contact_name, r.business_email, r.message, r.created_at,
      (r.user_id<>reviewer and b.is_active and b.owner_user_id is null and not b.is_claimed
        and not public.qmaps_is_demo_place(b.id,b.name)
        and exists (
          select 1 from auth.users u join qmaps_private.accounts a on a.user_id=u.id
          where u.id=r.user_id and u.deleted_at is null
        )) is true
    from public.business_claim_requests r join public.businesses b on b.id=r.business_id
    where r.status='pending' order by r.created_at,r.id;
end;
$$;

revoke all on function public.qmaps_pending_place_claims_with_availability() from public,anon,qmaps_gateway;
grant execute on function public.qmaps_pending_place_claims_with_availability() to authenticated;
commit;
