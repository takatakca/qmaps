\set ON_ERROR_STOP on
begin;

insert into auth.users(id) values
  ('1a5a0000-0000-4000-8000-000000000001'),
  ('1a5a0000-0000-4000-8000-000000000002'),
  ('1a5a0000-0000-4000-8000-000000000003');
insert into public.user_roles(user_id, role) values
  ('1a5a0000-0000-4000-8000-000000000001', 'admin'),
  ('1a5a0000-0000-4000-8000-000000000003', 'merchant');
insert into public.businesses(id, name, city, address, is_active, owner_user_id) values
  ('2a5a0000-0000-4000-8000-000000000001', 'Recette visibilité', 'Laval', 'Adresse de recette', true, '1a5a0000-0000-4000-8000-000000000002'),
  ('2a5a0000-0000-4000-8000-000000000002', 'Commerce du marchand témoin', 'Laval', 'Autre adresse de recette', true, '1a5a0000-0000-4000-8000-000000000003');

set local role authenticated;
select set_config('request.jwt.claim.sub', '1a5a0000-0000-4000-8000-000000000003', true);
do $$
declare listing uuid := '2a5a0000-0000-4000-8000-000000000001';
begin
  if not exists (select 1 from public.businesses where id = listing and is_active) then
    raise exception 'An unrelated merchant should see a public listing';
  end if;
  begin
    update public.businesses set is_active = false where id = listing and is_active returning id into listing;
    if found then raise exception 'Unrelated merchant hid a listing'; end if;
  exception when insufficient_privilege then null;
  end;
end $$;

reset role;
set local role anon;
select set_config('request.jwt.claim.sub', '', true);
do $$
declare listing uuid := '2a5a0000-0000-4000-8000-000000000001';
begin
  if not exists (select 1 from public.businesses where id = listing and is_active) then
    raise exception 'Anonymous should see a public listing';
  end if;
  begin
    update public.businesses set is_active = false where id = listing and is_active returning id into listing;
    if found then raise exception 'Anonymous hid a listing'; end if;
  exception when insufficient_privilege then null;
  end;
end $$;

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub', '1a5a0000-0000-4000-8000-000000000001', true);
do $$
declare
  listing constant uuid := '2a5a0000-0000-4000-8000-000000000001';
  receipt_id uuid;
  receipt_visible boolean;
begin
  -- Same conditional update and returned projection as the Classic client.
  update public.businesses set is_active = false where id = listing and is_active = true
  returning id, is_active into receipt_id, receipt_visible;
  if receipt_id is distinct from listing or receipt_visible is distinct from false then
    raise exception 'Admin did not receive the exact inactive receipt';
  end if;
  if not exists (select 1 from public.businesses where id = listing and not is_active) then
    raise exception 'Admin could not reread the inactive listing';
  end if;

  update public.businesses set is_active = false where id = listing and is_active = true
  returning id, is_active into receipt_id, receipt_visible;
  if found then raise exception 'A repeated stale hide returned a receipt'; end if;
end $$;

select set_config('request.jwt.claim.sub', '1a5a0000-0000-4000-8000-000000000002', true);
do $$ begin
  if not exists (select 1 from public.businesses where id = '2a5a0000-0000-4000-8000-000000000001' and not is_active) then
    raise exception 'The owner lost access to their inactive business';
  end if;
end $$;

select set_config('request.jwt.claim.sub', '1a5a0000-0000-4000-8000-000000000003', true);
do $$
declare
  listing constant uuid := '2a5a0000-0000-4000-8000-000000000001';
  receipt_id uuid;
begin
  if exists (select 1 from public.businesses where id = listing) then
    raise exception 'Unrelated merchant can read an inactive listing';
  end if;
  begin
    update public.businesses set is_active = true where id = listing and is_active = false returning id into receipt_id;
    if found then raise exception 'Unrelated merchant restored a listing'; end if;
  exception when insufficient_privilege then null;
  end;
end $$;

reset role;
set local role anon;
select set_config('request.jwt.claim.sub', '', true);
do $$
declare
  listing constant uuid := '2a5a0000-0000-4000-8000-000000000001';
  receipt_id uuid;
begin
  if exists (select 1 from public.businesses where id = listing) then
    raise exception 'Anonymous can read an inactive listing';
  end if;
  begin
    update public.businesses set is_active = true where id = listing and is_active = false returning id into receipt_id;
    if found then raise exception 'Anonymous restored a listing'; end if;
  exception when insufficient_privilege then null;
  end;
end $$;

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub', '1a5a0000-0000-4000-8000-000000000001', true);
do $$
declare
  listing constant uuid := '2a5a0000-0000-4000-8000-000000000001';
  receipt_id uuid;
  receipt_visible boolean;
begin
  update public.businesses set is_active = true where id = listing and is_active = false
  returning id, is_active into receipt_id, receipt_visible;
  if receipt_id is distinct from listing or receipt_visible is distinct from true then
    raise exception 'Admin did not receive the exact active receipt';
  end if;
end $$;

reset role;
set local role anon;
select set_config('request.jwt.claim.sub', '', true);
do $$ begin
  if not exists (select 1 from public.businesses where id = '2a5a0000-0000-4000-8000-000000000001' and is_active) then
    raise exception 'The restored listing is not public again';
  end if;
end $$;
rollback;
