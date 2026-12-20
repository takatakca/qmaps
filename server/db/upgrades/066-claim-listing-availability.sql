\set ON_ERROR_STOP on
begin;

-- The canonical listing can still resolve a legacy row whose status
-- disagrees with is_active. Use directory availability for new claims
-- and approvals, while keeping exact retries and historical decisions.

create or replace function public.qmaps_submit_place_claim(place_id uuid, contact text, email text, note text)
returns text language plpgsql security definer set search_path='' as $$
declare
  applicant uuid := auth.uid();
  place public.businesses%rowtype;
  prior text;
  same_details boolean;
  clean_contact text := btrim(contact);
  clean_email text := btrim(email);
  clean_note text := btrim(note);
begin
  if applicant is null then raise insufficient_privilege; end if;
  perform 1 from auth.users u join qmaps_private.accounts a on a.user_id=u.id
    where u.id=applicant and u.deleted_at is null for key share of u;
  if not found then raise insufficient_privilege; end if;
  if clean_contact is null or char_length(clean_contact) not between 1 and 120
    or clean_email is null or char_length(clean_email) not between 3 and 254
    or clean_email !~ '^[^[:space:]@]+@[^[:space:]@.]+([.][^[:space:]@.]+)+$'
    or clean_note is null or char_length(clean_note) not between 12 and 1000 then
    raise check_violation;
  end if;

  lock table public.businesses in row exclusive mode;
  select b.* into place from public.businesses b where b.id=place_id for update;
  if not found then return 'not_found'; end if;
  if public.qmaps_is_demo_place(place.id,place.name) then return 'conflict'; end if;
  select r.status, r.contact_name is not distinct from clean_contact
      and r.business_email is not distinct from clean_email
      and r.message is not distinct from clean_note
    into prior, same_details
  from public.business_claim_requests r
  where r.business_id=place.id and r.user_id=applicant and r.status in ('pending','approved')
  order by (r.status='approved') desc,r.created_at desc,r.id desc limit 1;
  if prior='pending' then return case when same_details then 'pending' else 'conflict' end; end if;
  if not place.is_active or (place.status in ('open','temporarily_closed','seasonal')) is not true
    or not public.qmaps_can_see_publisher(place.owner_user_id) then return 'not_found'; end if;
  if place.owner_user_id is not null or place.is_claimed or prior='approved' then return 'conflict'; end if;

  insert into public.business_claim_requests(business_id,user_id,contact_name,business_email,message)
    values(place.id,applicant,clean_contact,clean_email,clean_note);
  return 'pending';
end;
$$;

create or replace function public.qmaps_submit_place_claim_with_receipt(
  place_id uuid, contact text, email text, note text, request_id uuid
)
returns text language plpgsql security definer set search_path='' as $$
declare
  applicant uuid := auth.uid();
  place public.businesses%rowtype;
  prior public.business_claim_requests%rowtype;
  clean_contact text := btrim(contact);
  clean_email text := btrim(email);
  clean_note text := btrim(note);
begin
  if applicant is null then raise insufficient_privilege; end if;
  perform 1 from auth.users u join qmaps_private.accounts a on a.user_id=u.id
    where u.id=applicant and u.deleted_at is null for key share of u;
  if not found then raise insufficient_privilege; end if;

  if clean_contact is null or char_length(clean_contact) not between 1 and 120
    or clean_email is null or char_length(clean_email) not between 3 and 254
    or clean_email !~ '^[^[:space:]@]+@[^[:space:]@.]+([.][^[:space:]@.]+)+$'
    or clean_note is null or char_length(clean_note) not between 12 and 1000
    or request_id is null
    or request_id::text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
    raise check_violation;
  end if;

  lock table public.businesses in row exclusive mode;
  select b.* into place from public.businesses b where b.id=place_id for update;
  if not found then return 'not_found'; end if;

  -- The receipt is bound to this applicant, listing and exact normalized
  -- submission. Read it first, even if a decision or ownership changed since
  -- the first attempt. The listing lock serializes submissions and decisions.
  select r.* into prior from public.business_claim_requests r
    where r.business_id=place.id and r.user_id=applicant and r.submission_id=request_id;
  if found then
    if prior.contact_name is distinct from clean_contact
      or prior.business_email is distinct from clean_email
      or prior.message is distinct from clean_note then
      return 'conflict';
    end if;
    return case when prior.resolution_reason='superseded' then 'superseded' else prior.status end;
  end if;

  if public.qmaps_is_demo_place(place.id,place.name) then return 'conflict'; end if;
  if exists (
    select 1 from public.business_claim_requests r
    where r.business_id=place.id and r.user_id=applicant and r.status='pending'
  ) then return 'conflict'; end if;
  if not place.is_active or (place.status in ('open','temporarily_closed','seasonal')) is not true
    or not public.qmaps_can_see_publisher(place.owner_user_id) then return 'not_found'; end if;
  if place.owner_user_id is not null or place.is_claimed or exists (
    select 1 from public.business_claim_requests r
    where r.business_id=place.id and r.user_id=applicant and r.status='approved'
  ) then return 'conflict'; end if;

  insert into public.business_claim_requests(business_id,user_id,contact_name,business_email,message,submission_id)
    values(place.id,applicant,clean_contact,clean_email,clean_note,request_id);
  return 'pending';
end;
$$;

create or replace function public.qmaps_pending_place_claims_with_availability()
returns table(id uuid, "placeId" uuid, "placeName" text, "contactName" text, email text,
              message text, "createdAt" timestamptz, "approvalAvailable" boolean)
language plpgsql stable security definer set search_path='' as $$
declare reviewer uuid := auth.uid();
begin
  if reviewer is null or public.has_role(reviewer,'admin') is not true then raise insufficient_privilege; end if;
  return query
    select r.id, b.id, b.name, r.contact_name, r.business_email, r.message, r.created_at,
      (r.user_id<>reviewer and b.is_active and b.status in ('open','temporarily_closed','seasonal')
        and b.owner_user_id is null and not b.is_claimed
        and not public.qmaps_is_demo_place(b.id,b.name)
        and exists (
          select 1 from auth.users u join qmaps_private.accounts a on a.user_id=u.id
          where u.id=r.user_id and u.deleted_at is null
        )) is true
    from public.business_claim_requests r join public.businesses b on b.id=r.business_id
    where r.status='pending' order by r.created_at,r.id;
end;
$$;

create or replace function public.qmaps_decide_place_claim(claim_id uuid, decision text, confirmed boolean)
returns text language plpgsql security definer set search_path='' as $function$
declare reviewer uuid := auth.uid(); target_id uuid; applicant uuid; item public.business_claim_requests%rowtype;
  result_status text; initial_reason text;
begin
  if public.has_role(reviewer,'admin') is not true then raise insufficient_privilege; end if;
  if confirmed is not true or decision is null or decision not in ('approve','reject') then raise check_violation; end if;

  select r.business_id,r.user_id,r.resolution_reason into target_id,applicant,initial_reason
    from public.business_claim_requests r where r.id=claim_id;
  if not found then return 'not_found'; end if;
  if initial_reason is not null then return 'conflict'; end if;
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
  if item.resolution_reason is not null then return 'conflict'; end if;
  if item.status=result_status then return result_status; end if;
  if item.status<>'pending' then return 'conflict'; end if;

  if decision='approve' then
    update public.businesses b set owner_user_id=applicant,is_claimed=true
      where b.id=target_id and b.is_active and b.status in ('open','temporarily_closed','seasonal')
        and b.owner_user_id is null and not b.is_claimed
        and not public.qmaps_is_demo_place(b.id,b.name);
    if not found then return 'conflict'; end if;
  end if;
  update public.business_claim_requests r set status=result_status,reviewed_by=reviewer,reviewed_at=now()
    where r.id=item.id;
  if decision='approve' then
    update public.business_claim_requests r set status='rejected',resolution_reason='superseded'
      where r.business_id=target_id and r.user_id<>applicant and r.status='pending'
        and r.resolution_reason is null and r.reviewed_by is null and r.reviewed_at is null and r.admin_note is null;
  end if;
  return result_status;
end;
$function$;

commit;
