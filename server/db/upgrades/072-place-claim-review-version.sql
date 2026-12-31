\set ON_ERROR_STOP on
begin;

-- One projection for the admin queue and for the locked, single-row recheck.
-- Bind the applicant without exposing the account ID. Retain the database's
-- timestamp precision before conversion to JavaScript dates.
create function public.qmaps_reviewable_place_claims(target_claim uuid)
returns table(id uuid, "placeId" uuid, "placeName" text, "contactName" text, email text,
              message text, "createdAt" timestamptz, "approvalAvailable" boolean, "reviewVersion" text)
language plpgsql stable security definer set search_path='' as $$
declare reviewer uuid := auth.uid();
begin
  if reviewer is null or public.has_role(reviewer,'admin') is not true then raise insufficient_privilege; end if;
  return query
    with pending as materialized (
      select r.id, r.user_id, r.business_id, b.name, r.contact_name, r.business_email, r.message, r.created_at,
        (r.user_id<>reviewer and b.is_active and b.status in ('open','temporarily_closed','seasonal')
          and b.owner_user_id is null and not b.is_claimed
          and not public.qmaps_is_demo_place(b.id,b.name)
          and exists (
            select 1 from auth.users u join qmaps_private.accounts a on a.user_id=u.id
            where u.id=r.user_id and u.deleted_at is null
          )) is true as available
      from public.business_claim_requests r join public.businesses b on b.id=r.business_id
      where r.status='pending' and (target_claim is null or r.id=target_claim)
    )
    select p.id, p.business_id, p.name, p.contact_name, p.business_email, p.message, p.created_at, p.available,
      encode(sha256(convert_to(jsonb_build_array(
        p.id, p.user_id, p.business_id, p.name, p.contact_name, p.business_email,
        p.message, extract(epoch from p.created_at), p.available
      )::text, 'UTF8')), 'hex')
    from pending p order by p.created_at,p.id;
end;
$$;

-- Preserve the lock order and the existing terminal receipt/replay rules.
-- Only a pending claim can change hands or record a new refusal.
create function public.qmaps_decide_reviewed_place_claim(
  target_claim uuid, decision text, requested_code text, expected_version text
)
returns table(status text, rejection_code text)
language plpgsql security definer set search_path='' as $$
declare
  reviewer uuid := auth.uid();
  target_place uuid;
  applicant uuid;
  item public.business_claim_requests%rowtype;
  current_version text;
begin
  if reviewer is null or public.has_role(reviewer,'admin') is not true then raise insufficient_privilege; end if;
  if decision is null or decision not in ('approve','reject') or
     (requested_code is not null and decision<>'reject') or
     expected_version is null or expected_version !~ '^[0-9a-f]{64}$' then raise check_violation; end if;

  select r.business_id,r.user_id into target_place,applicant
    from public.business_claim_requests r where r.id=target_claim;
  if not found then return query select 'not_found'::text,null::text; return; end if;
  if decision='approve' and applicant=reviewer then raise insufficient_privilege; end if;
  perform 1 from auth.users u where u.id=applicant for share;
  perform 1 from qmaps_private.accounts a where a.user_id=applicant for share;
  lock table public.businesses in row exclusive mode;
  perform 1 from public.businesses b where b.id=target_place for update;
  if not found then return query select 'not_found'::text,null::text; return; end if;
  select r.* into item from public.business_claim_requests r where r.id=target_claim for update;
  if not found then return query select 'not_found'::text,null::text; return; end if;
  if item.user_id is distinct from applicant or item.business_id is distinct from target_place then
    return query select 'stale'::text,null::text; return;
  end if;
  if item.status='pending' then
    select q."reviewVersion" into current_version from public.qmaps_reviewable_place_claims(target_claim) q;
    if current_version is distinct from expected_version then
      return query select 'stale'::text,null::text; return;
    end if;
  end if;

  if requested_code is not null then
    return query select * from public.qmaps_reject_place_claim_with_code(target_claim,requested_code);
  else
    return query select public.qmaps_decide_place_claim(target_claim,decision,true),null::text;
  end if;
end;
$$;

revoke all on function public.qmaps_reviewable_place_claims(uuid),
  public.qmaps_decide_reviewed_place_claim(uuid,text,text,text) from public,anon,qmaps_gateway;
grant execute on function public.qmaps_reviewable_place_claims(uuid),
  public.qmaps_decide_reviewed_place_claim(uuid,text,text,text) to authenticated;
commit;
