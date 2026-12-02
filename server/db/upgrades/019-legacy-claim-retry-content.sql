\set ON_ERROR_STOP on
begin;

-- Legacy clients can retry without a key, but an existing pending request
-- is only evidence for the same normalized details, not a changed draft.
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
  if not place.is_active or not public.qmaps_can_see_publisher(place.owner_user_id) then return 'not_found'; end if;
  if place.owner_user_id is not null or place.is_claimed or prior='approved' then return 'conflict'; end if;

  insert into public.business_claim_requests(business_id,user_id,contact_name,business_email,message)
    values(place.id,applicant,clean_contact,clean_email,clean_note);
  return 'pending';
end;
$$;

revoke all on function public.qmaps_submit_place_claim(uuid,text,text,text) from public,anon,qmaps_gateway;
grant execute on function public.qmaps_submit_place_claim(uuid,text,text,text) to authenticated;
commit;
