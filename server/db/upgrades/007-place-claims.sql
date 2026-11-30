\set ON_ERROR_STOP on
begin;

-- Native QMAPS requests use the existing queue because FLEXS withdrawal
-- preserves listings with pending/approved requests. Access is via scoped
-- functions only, not the legacy table policies or client-supplied user IDs.
revoke all on public.business_claim_requests from public, anon, authenticated, qmaps_gateway;
create index if not exists qmaps_claim_requests_place_account_history
  on public.business_claim_requests (business_id, user_id, created_at desc, id desc);

-- Match only the checked-in example identities used by the public UI.
-- A real listing with the same name (or a repurposed ID) is not synthetic.
create or replace function public.qmaps_is_demo_place(place_id uuid, place_name text)
returns boolean language sql immutable strict set search_path='' as $$
  select exists (
    select 1 from (values
      ('a9bf0001-0000-4000-8000-000000000001'::uuid,'Bistro de nuit'),
      ('a9bf0001-0000-4000-8000-000000000002'::uuid,'Café du quartier'),
      ('a9bf0001-0000-4000-8000-000000000003'::uuid,'Atelier de services')
    ) as d(id,title)
    where d.id=place_id and place_name in (d.title,'QMAPS Démo — '||d.title)
  )
$$;
revoke all on function public.qmaps_is_demo_place(uuid,text) from public;
grant execute on function public.qmaps_is_demo_place(uuid,text) to anon,authenticated;

create or replace function public.qmaps_place_claim_status(place_id uuid)
returns text language plpgsql stable security definer set search_path='' as $$
declare applicant uuid := auth.uid(); own_status text;
begin
  if applicant is null or not exists (
    select 1 from qmaps_private.accounts a join auth.users u on u.id=a.user_id
    where a.user_id=applicant and u.deleted_at is null
  ) then raise insufficient_privilege; end if;

  select r.status into own_status from public.business_claim_requests r
  where r.business_id=place_id and r.user_id=applicant
  order by case r.status when 'approved' then 0 when 'pending' then 1 else 2 end,
    r.created_at desc, r.id desc limit 1;
  if found then return own_status; end if;
  if exists (select 1 from public.businesses b where b.id=place_id and b.is_active
      and public.qmaps_can_see_publisher(b.owner_user_id)) then return 'none'; end if;
  return 'not_found';
end;
$$;

create or replace function public.qmaps_submit_place_claim(place_id uuid, contact text, email text, note text)
returns text language plpgsql security definer set search_path='' as $$
declare applicant uuid := auth.uid(); place public.businesses%rowtype; prior text;
begin
  if applicant is null then raise insufficient_privilege; end if;
  perform 1 from auth.users u join qmaps_private.accounts a on a.user_id=u.id
    where u.id=applicant and u.deleted_at is null for key share of u;
  if not found then raise insufficient_privilege; end if;
  if contact is null or char_length(btrim(contact)) not between 1 and 120
    or email is null or char_length(btrim(email)) not between 3 and 254
    or btrim(email) !~ '^[^[:space:]@]+@[^[:space:]@.]+([.][^[:space:]@.]+)+$'
    or note is null or char_length(btrim(note)) not between 12 and 1000 then
    raise check_violation;
  end if;

  -- Match the FLEXS withdrawal lock order. Upgrading an implicit ROW SHARE
  -- lock later, after writing the claim, could deadlock with withdrawal.
  lock table public.businesses in row exclusive mode;
  select b.* into place from public.businesses b where b.id=place_id for update;
  if not found then return 'not_found'; end if;
  if public.qmaps_is_demo_place(place.id,place.name) then return 'conflict'; end if;
  select r.status into prior from public.business_claim_requests r
  where r.business_id=place.id and r.user_id=applicant and r.status in ('pending','approved')
  order by (r.status='approved') desc limit 1;
  if prior='pending' then return 'pending'; end if;
  if not place.is_active or not public.qmaps_can_see_publisher(place.owner_user_id) then return 'not_found'; end if;
  if place.owner_user_id is not null or place.is_claimed or prior='approved' then return 'conflict'; end if;

  insert into public.business_claim_requests(business_id,user_id,contact_name,business_email,message)
    values(place.id,applicant,btrim(contact),btrim(email),btrim(note));
  return 'pending';
end;
$$;

create or replace function public.qmaps_pending_place_claims()
returns table(id uuid, "placeId" uuid, "placeName" text, "contactName" text, email text,
              message text, "createdAt" timestamptz)
language plpgsql stable security definer set search_path='' as $$
begin
  if public.has_role(auth.uid(),'admin') is not true then raise insufficient_privilege; end if;
  return query select r.id, b.id, b.name, r.contact_name, r.business_email, r.message, r.created_at
    from public.business_claim_requests r join public.businesses b on b.id=r.business_id
    where r.status='pending' order by r.created_at,r.id;
end;
$$;

create or replace function public.qmaps_decide_place_claim(claim_id uuid, decision text, confirmed boolean)
returns text language plpgsql security definer set search_path='' as $$
declare reviewer uuid := auth.uid(); target_id uuid; applicant uuid; item public.business_claim_requests%rowtype;
  result_status text;
begin
  if public.has_role(reviewer,'admin') is not true then raise insufficient_privilege; end if;
  if confirmed is not true or decision is null or decision not in ('approve','reject') then
    raise check_violation;
  end if;

  select r.business_id,r.user_id into target_id,applicant
    from public.business_claim_requests r where r.id=claim_id;
  if not found then return 'not_found'; end if;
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
  if item.status=result_status then return result_status; end if;
  if item.status<>'pending' then return 'conflict'; end if;

  if decision='approve' then
    -- A separate administrator confirms offline evidence. The first
    -- legitimate ownership assignment wins and provenance is untouched.
    update public.businesses b set owner_user_id=applicant,is_claimed=true
      where b.id=target_id and b.is_active and b.owner_user_id is null and not b.is_claimed
        and not public.qmaps_is_demo_place(b.id,b.name);
    if not found then return 'conflict'; end if;
  end if;
  update public.business_claim_requests r set
    status=result_status, reviewed_by=reviewer, reviewed_at=now()
    where r.id=item.id;
  return result_status;
end;
$$;

revoke all on function public.qmaps_place_claim_status(uuid) from public,anon,qmaps_gateway;
revoke all on function public.qmaps_submit_place_claim(uuid,text,text,text) from public,anon,qmaps_gateway;
revoke all on function public.qmaps_pending_place_claims() from public,anon,qmaps_gateway;
revoke all on function public.qmaps_decide_place_claim(uuid,text,boolean) from public,anon,qmaps_gateway;
grant execute on function public.qmaps_place_claim_status(uuid),
  public.qmaps_submit_place_claim(uuid,text,text,text), public.qmaps_pending_place_claims(),
  public.qmaps_decide_place_claim(uuid,text,boolean) to authenticated;
commit;
