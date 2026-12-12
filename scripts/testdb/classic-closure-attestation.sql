-- Disposable Classic stack only. All fixtures rolled back.
begin;
insert into auth.users(id) values ('e1111111-1111-4111-8111-111111111111');
insert into public.account_deletion_requests(id,user_id,status) values
 ('e2222222-2222-4222-8222-222222222221','e1111111-1111-4111-8111-111111111111','processing'),
 ('e2222222-2222-4222-8222-222222222222','e1111111-1111-4111-8111-111111111112','processing');
do $$
begin
  begin
    update public.account_deletion_requests set status='completed' where id='e2222222-2222-4222-8222-222222222222';
    raise exception 'Unattested completion accepted';
  exception when check_violation then null; end;
  begin
    perform qmaps_closure_private.attest_erasure('e2222222-2222-4222-8222-222222222221','synthetic-receipt');
    raise exception 'Existing Auth identity accepted';
  exception when check_violation then null; end;
  begin
    update public.account_deletion_requests set user_id=gen_random_uuid() where id='e2222222-2222-4222-8222-222222222221';
    raise exception 'Identity mutation accepted';
  exception when check_violation then null; end;
  if has_schema_privilege('authenticated','qmaps_closure_private','USAGE')
     or has_table_privilege('authenticated','qmaps_closure_private.erasure_attestations','INSERT')
     or has_function_privilege('authenticated','qmaps_closure_private.attest_erasure(uuid,text)','EXECUTE') then
    raise exception 'Application role can attest erasure';
  end if;
  perform qmaps_closure_private.attest_erasure('e2222222-2222-4222-8222-222222222222','synthetic-receipt');
  update public.account_deletion_requests set status='completed' where id='e2222222-2222-4222-8222-222222222222';
  if not exists(select 1 from public.account_deletion_requests where id='e2222222-2222-4222-8222-222222222222' and status='completed') then
    raise exception 'Attested completion failed';
  end if;
  begin
    update public.account_deletion_requests set status='processing' where id='e2222222-2222-4222-8222-222222222222';
    raise exception 'Completed request reopened';
  exception when check_violation then null; end;
  begin
    update public.account_deletion_requests set processed_at=clock_timestamp() where id='e2222222-2222-4222-8222-222222222222';
    raise exception 'Completed receipt timestamp changed';
  exception when check_violation then null; end;
  update public.account_deletion_requests set internal_note='synthetic historical note' where id='e2222222-2222-4222-8222-222222222222';
end $$;
-- Exercise the actual application role with a synthetic administrator.
insert into auth.users(id) values ('e1111111-1111-4111-8111-111111111113');
insert into public.user_roles(user_id,role) values ('e1111111-1111-4111-8111-111111111113','admin');
select set_config('request.jwt.claim.sub','e1111111-1111-4111-8111-111111111113',true);
set local role authenticated;
do $$
begin
  if not public.has_role(auth.uid(),'admin') then raise exception 'Synthetic admin not authenticated'; end if;
  begin
    update public.account_deletion_requests set status='completed' where id='e2222222-2222-4222-8222-222222222221';
    raise exception 'Direct completion did not raise check violation';
  exception when check_violation then null; end;
  begin
    perform qmaps_closure_private.attest_erasure('e2222222-2222-4222-8222-222222222221','forged');
    raise exception 'Direct attestation accepted';
  exception when insufficient_privilege then null; end;
  begin
    update public.account_deletion_requests set status='processing'
      where id='e2222222-2222-4222-8222-222222222222';
    raise exception 'Authenticated administrator reopened completed request';
  exception when check_violation then null; end;
  begin
    update public.account_deletion_requests set processed_by=auth.uid()
      where id='e2222222-2222-4222-8222-222222222222';
    raise exception 'Authenticated administrator changed completed receipt actor';
  exception when check_violation then null; end;
  update public.account_deletion_requests set internal_note='synthetic administrator note'
    where id='e2222222-2222-4222-8222-222222222222';
  if not exists (select 1 from public.account_deletion_requests
    where id='e2222222-2222-4222-8222-222222222222'
      and status='completed' and internal_note='synthetic administrator note') then
    raise exception 'Completed request note was not saved by authenticated administrator';
  end if;
end $$;
reset role;
rollback;
