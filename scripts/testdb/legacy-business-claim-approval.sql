\set ON_ERROR_STOP on
begin;

insert into auth.users(id) values
  ('1a5b0000-0000-4000-8000-000000000001'), -- Administrator
  ('1a5b0000-0000-4000-8000-000000000002'), -- Applicant
  ('1a5b0000-0000-4000-8000-000000000003'), -- Existing merchant
  ('1a5b0000-0000-4000-8000-000000000004'), -- Unrelated owner / competing applicant
  ('1a5b0000-0000-4000-8000-000000000005'), -- Role insertion raises
  ('1a5b0000-0000-4000-8000-000000000006'), -- Role insertion silently skips
  ('1a5b0000-0000-4000-8000-000000000007'); -- Second administrator
insert into public.user_roles(user_id, role) values
  ('1a5b0000-0000-4000-8000-000000000001', 'admin'),
  ('1a5b0000-0000-4000-8000-000000000003', 'merchant'),
  ('1a5b0000-0000-4000-8000-000000000007', 'admin');

insert into public.businesses(id, name, city, address, is_active, owner_user_id, is_claimed) values
  ('2a5b0000-0000-4000-8000-000000000001', 'Recette neuve', 'Laval', 'Adresse de recette', true, null, false),
  ('2a5b0000-0000-4000-8000-000000000002', 'Recette déjà attribuée', 'Laval', 'Adresse de recette', true, '1a5b0000-0000-4000-8000-000000000003', true),
  ('2a5b0000-0000-4000-8000-000000000003', 'Recette détenue', 'Laval', 'Adresse de recette', true, '1a5b0000-0000-4000-8000-000000000004', true),
  ('2a5b0000-0000-4000-8000-000000000004', 'Recette inactive', 'Laval', 'Adresse de recette', false, null, false),
  ('2a5b0000-0000-4000-8000-000000000005', 'Recette rôle refusé', 'Laval', 'Adresse de recette', true, null, false),
  ('2a5b0000-0000-4000-8000-000000000006', 'Recette rôle absent', 'Laval', 'Adresse de recette', true, null, false),
  ('2a5b0000-0000-4000-8000-000000000007', 'Recette attribution absente', 'Laval', 'Adresse de recette', true, null, false),
  ('2a5b0000-0000-4000-8000-000000000008', 'Autre fiche du marchand', 'Laval', 'Adresse de recette', true, '1a5b0000-0000-4000-8000-000000000003', true);
insert into public.business_claims(id, business_id, user_id, status, updated_at) values
  ('3a5b0000-0000-4000-8000-000000000001', '2a5b0000-0000-4000-8000-000000000001', '1a5b0000-0000-4000-8000-000000000002', 'pending', '2026-12-01T14:00:00.000001Z'),
  ('3a5b0000-0000-4000-8000-000000000002', '2a5b0000-0000-4000-8000-000000000002', '1a5b0000-0000-4000-8000-000000000003', 'pending', '2026-12-01T14:00:00.000001Z'),
  ('3a5b0000-0000-4000-8000-000000000003', '2a5b0000-0000-4000-8000-000000000003', '1a5b0000-0000-4000-8000-000000000002', 'pending', '2026-12-01T14:00:00.000001Z'),
  ('3a5b0000-0000-4000-8000-000000000004', '2a5b0000-0000-4000-8000-000000000004', '1a5b0000-0000-4000-8000-000000000002', 'pending', '2026-12-01T14:00:00.000001Z'),
  ('3a5b0000-0000-4000-8000-000000000005', '2a5b0000-0000-4000-8000-000000000005', '1a5b0000-0000-4000-8000-000000000005', 'pending', '2026-12-01T14:00:00.000001Z'),
  ('3a5b0000-0000-4000-8000-000000000006', '2a5b0000-0000-4000-8000-000000000006', '1a5b0000-0000-4000-8000-000000000006', 'pending', '2026-12-01T14:00:00.000001Z'),
  ('3a5b0000-0000-4000-8000-000000000007', '2a5b0000-0000-4000-8000-000000000001', '1a5b0000-0000-4000-8000-000000000004', 'rejected', '2026-12-01T14:00:00.000001Z'),
  ('3a5b0000-0000-4000-8000-000000000008', '2a5b0000-0000-4000-8000-000000000001', '1a5b0000-0000-4000-8000-000000000004', 'pending', '2026-12-01T14:00:00.000001Z'),
  ('3a5b0000-0000-4000-8000-000000000009', '2a5b0000-0000-4000-8000-000000000002', '1a5b0000-0000-4000-8000-000000000003', 'approved', '2026-12-01T14:00:00.000001Z'),
  ('3a5b0000-0000-4000-8000-000000000010', '2a5b0000-0000-4000-8000-000000000007', '1a5b0000-0000-4000-8000-000000000004', 'pending', '2026-12-01T14:00:00.000001Z'),
  ('3a5b0000-0000-4000-8000-000000000011', '2a5b0000-0000-4000-8000-000000000001', '1a5b0000-0000-4000-8000-000000000001', 'pending', '2026-12-01T14:00:00.000001Z');

create function pg_temp.qmaps_test_legacy_claim_role_failure() returns trigger language plpgsql as $$
begin
  if new.user_id = '1a5b0000-0000-4000-8000-000000000005' then
    raise check_violation using message = 'Intentional merchant grant failure';
  end if;
  return null;
end;
$$;
create trigger qmaps_test_legacy_claim_role_failure before insert on public.user_roles for each row
  when (new.role = 'merchant' and new.user_id in ('1a5b0000-0000-4000-8000-000000000005', '1a5b0000-0000-4000-8000-000000000006'))
  execute function pg_temp.qmaps_test_legacy_claim_role_failure();

create function pg_temp.qmaps_test_skip_legacy_claim_assignment() returns trigger language plpgsql as $$
begin
  return null;
end;
$$;
create trigger qmaps_test_skip_legacy_claim_assignment before update of owner_user_id on public.businesses for each row
  when (new.id = '2a5b0000-0000-4000-8000-000000000007') execute function pg_temp.qmaps_test_skip_legacy_claim_assignment();

do $$ begin
  if has_function_privilege('anon', 'public.qmaps_approve_legacy_business_claim(uuid,uuid,uuid,timestamptz)', 'execute')
    or not has_function_privilege('authenticated', 'public.qmaps_approve_legacy_business_claim(uuid,uuid,uuid,timestamptz)', 'execute')
    or has_schema_privilege('authenticated', 'qmaps_legacy_claim_private', 'usage') then
    raise exception 'Unexpected approval RPC or private receipt ACL';
  end if;
end $$;

set local role anon;
do $$ begin
  perform public.qmaps_approve_legacy_business_claim('3a5b0000-0000-4000-8000-000000000001',
    '2a5b0000-0000-4000-8000-000000000001', '1a5b0000-0000-4000-8000-000000000002', '2026-12-01T14:00:00.000001Z');
  raise exception 'Anonymous approval was allowed';
exception when insufficient_privilege then null;
end $$;

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub', '1a5b0000-0000-4000-8000-000000000002', true);
set local qmaps.user_id = '1a5b0000-0000-4000-8000-000000000002';
do $$ begin
  perform public.qmaps_approve_legacy_business_claim('3a5b0000-0000-4000-8000-000000000001',
    '2a5b0000-0000-4000-8000-000000000001', '1a5b0000-0000-4000-8000-000000000002', '2026-12-01T14:00:00.000001Z');
  raise exception 'The applicant approved their own claim';
exception when insufficient_privilege then null;
end $$;

select set_config('request.jwt.claim.sub', '1a5b0000-0000-4000-8000-000000000001', true);
set local qmaps.user_id = '1a5b0000-0000-4000-8000-000000000001';
do $$
declare
  revision constant timestamptz := '2026-12-01T14:00:00.000001Z';
  applicant constant uuid := '1a5b0000-0000-4000-8000-000000000002';
  existing_merchant constant uuid := '1a5b0000-0000-4000-8000-000000000003';
  competitor constant uuid := '1a5b0000-0000-4000-8000-000000000004';
  listing constant uuid := '2a5b0000-0000-4000-8000-000000000001';
  claim constant uuid := '3a5b0000-0000-4000-8000-000000000001';
  existing_listing constant uuid := '2a5b0000-0000-4000-8000-000000000002';
  existing_claim constant uuid := '3a5b0000-0000-4000-8000-000000000002';
  test_case record;
  receipt jsonb;
  replay jsonb;
begin
  begin
    perform public.qmaps_approve_legacy_business_claim(null, listing, applicant, revision);
    raise exception 'A null claim ID passed validation';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.qmaps_approve_legacy_business_claim('3a5b0000-0000-4000-8000-000000000011', listing,
      '1a5b0000-0000-4000-8000-000000000001', revision);
    raise exception 'An authenticated administrator approved their own claim';
  exception when insufficient_privilege then null;
  end;

  for test_case in
    select * from (values
      ('wrong listing', claim, existing_listing, applicant, revision),
      ('wrong applicant', claim, listing, existing_merchant, revision),
      ('stale revision', claim, listing, applicant, revision - interval '1 microsecond'),
      ('rejected claim', '3a5b0000-0000-4000-8000-000000000007'::uuid, listing, competitor, revision),
      ('old approval without a receipt', '3a5b0000-0000-4000-8000-000000000009', existing_listing, existing_merchant, revision),
      ('other owner', '3a5b0000-0000-4000-8000-000000000003', '2a5b0000-0000-4000-8000-000000000003', applicant, revision),
      ('inactive listing', '3a5b0000-0000-4000-8000-000000000004', '2a5b0000-0000-4000-8000-000000000004', applicant, revision)
    ) as cases(label, claim_id, business_id, user_id, expected_updated_at)
  loop
    begin
      perform public.qmaps_approve_legacy_business_claim(test_case.claim_id, test_case.business_id,
        test_case.user_id, test_case.expected_updated_at);
      raise exception 'Conflict accepted: %', test_case.label;
    exception when sqlstate 'PT409' then null;
    end;
  end loop;

  begin
    perform public.qmaps_approve_legacy_business_claim('3a5b0000-0000-4000-8000-000000000005',
      '2a5b0000-0000-4000-8000-000000000005', '1a5b0000-0000-4000-8000-000000000005', revision);
    raise exception 'Role grant error did not abort approval';
  exception when check_violation then
    if sqlerrm <> 'Intentional merchant grant failure' then raise; end if;
  end;
  begin
    perform public.qmaps_approve_legacy_business_claim('3a5b0000-0000-4000-8000-000000000006',
      '2a5b0000-0000-4000-8000-000000000006', '1a5b0000-0000-4000-8000-000000000006', revision);
    raise exception 'Missing merchant role returned success';
  exception when check_violation then null;
  end;
  begin
    perform public.qmaps_approve_legacy_business_claim('3a5b0000-0000-4000-8000-000000000010',
      '2a5b0000-0000-4000-8000-000000000007', competitor, revision);
    raise exception 'A silent assignment failure returned approval';
  exception when check_violation then null;
  end;

  receipt := public.qmaps_approve_legacy_business_claim(claim, listing, applicant, revision);
  if (receipt - 'updated_at') is distinct from jsonb_build_object(
    'claim_id', claim, 'business_id', listing, 'user_id', applicant, 'status', 'approved',
    'owner_user_id', applicant, 'is_claimed', true, 'merchant', true
  ) or (receipt ->> 'updated_at')::timestamptz is distinct from transaction_timestamp() then
    raise exception 'Wrong approval receipt: %', receipt;
  end if;
  replay := public.qmaps_approve_legacy_business_claim(claim, listing, applicant, revision);
  if replay is distinct from receipt then raise exception 'Replay did not return the original receipt'; end if;

  receipt := public.qmaps_approve_legacy_business_claim(existing_claim, existing_listing, existing_merchant, revision);
  if (receipt - 'updated_at') is distinct from jsonb_build_object(
    'claim_id', existing_claim, 'business_id', existing_listing, 'user_id', existing_merchant, 'status', 'approved',
    'owner_user_id', existing_merchant, 'is_claimed', true, 'merchant', true
  ) or (receipt ->> 'updated_at')::timestamptz is distinct from transaction_timestamp() then
    raise exception 'Existing ownership and role did not produce a receipt: %', receipt;
  end if;

  begin
    perform public.qmaps_approve_legacy_business_claim('3a5b0000-0000-4000-8000-000000000008', listing, competitor, revision);
    raise exception 'Competing claim overwrote the newly assigned owner';
  exception when sqlstate 'PT409' then null;
  end;
end $$;

select set_config('request.jwt.claim.sub', '1a5b0000-0000-4000-8000-000000000007', true);
set local qmaps.user_id = '1a5b0000-0000-4000-8000-000000000007';
do $$ begin
  perform public.qmaps_approve_legacy_business_claim('3a5b0000-0000-4000-8000-000000000001',
    '2a5b0000-0000-4000-8000-000000000001', '1a5b0000-0000-4000-8000-000000000002', '2026-12-01T14:00:00.000001Z');
  raise exception 'Another administrator could replay the original decision';
exception when sqlstate 'PT409' then null;
end $$;

reset role;
select set_config('request.jwt.claim.sub', '1a5b0000-0000-4000-8000-000000000001', true);
set local qmaps.user_id = '1a5b0000-0000-4000-8000-000000000001';
do $$
declare
  listing constant uuid := '2a5b0000-0000-4000-8000-000000000001';
  claim constant uuid := '3a5b0000-0000-4000-8000-000000000001';
  applicant constant uuid := '1a5b0000-0000-4000-8000-000000000002';
  existing_listing constant uuid := '2a5b0000-0000-4000-8000-000000000002';
  existing_claim constant uuid := '3a5b0000-0000-4000-8000-000000000002';
  other_listing constant uuid := '2a5b0000-0000-4000-8000-000000000008';
  existing_merchant constant uuid := '1a5b0000-0000-4000-8000-000000000003';
  competitor constant uuid := '1a5b0000-0000-4000-8000-000000000004';
  revision constant timestamptz := '2026-12-01T14:00:00.000001Z';
begin
  if not exists (select 1 from public.businesses where id = listing and owner_user_id = applicant and is_claimed and is_active)
    or not exists (select 1 from public.business_claims where id = claim and status = 'approved' and updated_at = transaction_timestamp())
    or (select count(*) from public.user_roles where user_id = applicant and role = 'merchant') <> 1 then
    raise exception 'Approval failed to persist ownership, decision or role';
  end if;
  if (select count(*) from public.user_roles where user_id = '1a5b0000-0000-4000-8000-000000000003' and role = 'merchant') <> 1 then
    raise exception 'Approval duplicated or replaced an existing merchant role';
  end if;
  if (select count(*) from qmaps_legacy_claim_private.approval_receipts
    where claim_id in (claim, existing_claim)) <> 2 then
    raise exception 'An approval did not store exactly one private receipt';
  end if;
  if (select count(*) from public.business_claims where id in ('3a5b0000-0000-4000-8000-000000000005', '3a5b0000-0000-4000-8000-000000000006', '3a5b0000-0000-4000-8000-000000000010')
    and status = 'pending' and updated_at = revision) <> 3
    or (select count(*) from public.businesses where id in ('2a5b0000-0000-4000-8000-000000000005', '2a5b0000-0000-4000-8000-000000000006', '2a5b0000-0000-4000-8000-000000000007')
      and owner_user_id is null and not is_claimed) <> 3
    or exists (select 1 from public.user_roles where role = 'merchant'
      and user_id in ('1a5b0000-0000-4000-8000-000000000004', '1a5b0000-0000-4000-8000-000000000005', '1a5b0000-0000-4000-8000-000000000006')) then
    raise exception 'A failed approval left a partial commit';
  end if;

  delete from public.user_roles where user_id = applicant and role = 'merchant';
  begin
    perform public.qmaps_approve_legacy_business_claim(claim, listing, applicant, revision);
    raise exception 'Replay approved a claim after its role was removed';
  exception when sqlstate 'PT409' then null;
  end;
  if exists (select 1 from public.user_roles where user_id = applicant and role = 'merchant') then
    raise exception 'Replay restored a deliberately removed role';
  end if;
  insert into public.user_roles(user_id, role) values (applicant, 'merchant');
  update public.businesses set owner_user_id = '1a5b0000-0000-4000-8000-000000000004' where id = listing;
  begin
    perform public.qmaps_approve_legacy_business_claim(claim, listing, applicant, revision);
    raise exception 'Replay approved a claim after an ownership transfer';
  exception when sqlstate 'PT409' then null;
  end;
  if not exists (select 1 from public.businesses where id = listing and owner_user_id = competitor) then
    raise exception 'Replay reversed a later transfer';
  end if;

  -- The update trigger uses now(). Within this transaction these changes leave the approval timestamp equal.
  update public.business_claims set business_id = other_listing where id = existing_claim;
  begin
    perform public.qmaps_approve_legacy_business_claim(existing_claim, other_listing, existing_merchant, revision);
    raise exception 'Replay accepted a different listing with the same approval timestamp';
  exception when sqlstate 'PT409' then null;
  end;
  update public.business_claims set business_id = existing_listing, user_id = competitor where id = existing_claim;
  update public.businesses set owner_user_id = competitor where id = existing_listing;
  insert into public.user_roles(user_id, role) values (competitor, 'merchant');
  begin
    perform public.qmaps_approve_legacy_business_claim(existing_claim, existing_listing, competitor, revision);
    raise exception 'Replay accepted a different applicant with the same approval timestamp';
  exception when sqlstate 'PT409' then null;
  end;
end $$;

rollback;
