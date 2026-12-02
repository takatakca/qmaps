\set ON_ERROR_STOP on
begin;

-- Requests acquire the businesses lock as part of the listing lock order.
-- Fail before DDL rather than queue an exclusive claim lock behind a reader.
lock table public.businesses in row exclusive mode;
lock table public.business_claim_requests in access exclusive mode nowait;

alter table public.business_claim_requests add column if not exists submission_id uuid;
create unique index if not exists qmaps_claim_submission_key
  on public.business_claim_requests (business_id,user_id,submission_id)
  where submission_id is not null;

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
  if not place.is_active or not public.qmaps_can_see_publisher(place.owner_user_id) then return 'not_found'; end if;
  if place.owner_user_id is not null or place.is_claimed or exists (
    select 1 from public.business_claim_requests r
    where r.business_id=place.id and r.user_id=applicant and r.status='approved'
  ) then return 'conflict'; end if;

  insert into public.business_claim_requests(business_id,user_id,contact_name,business_email,message,submission_id)
    values(place.id,applicant,clean_contact,clean_email,clean_note,request_id);
  return 'pending';
end;
$$;

revoke all on function public.qmaps_submit_place_claim_with_receipt(uuid,text,text,text,uuid) from public,anon,qmaps_gateway;
grant execute on function public.qmaps_submit_place_claim_with_receipt(uuid,text,text,text,uuid) to authenticated;
commit;
