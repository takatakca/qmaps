\set ON_ERROR_STOP on
begin;

insert into auth.users(id) values
  ('1a590000-0000-4000-8000-000000000001'), ('1a590000-0000-4000-8000-000000000002'),
  ('1a590000-0000-4000-8000-000000000003');
insert into public.user_roles(user_id, role) values ('1a590000-0000-4000-8000-000000000001', 'admin');
insert into public.businesses(id,name,city,address,is_active,owner_user_id) values
  ('2a590000-0000-4000-8000-000000000001','Recette transfert','Laval','Adresse de recette',true,'1a590000-0000-4000-8000-000000000002');
insert into public.business_owner_transfer_requests(id,business_id,current_owner_user_id,requested_owner_user_id) values
  ('3a590000-0000-4000-8000-000000000001','2a590000-0000-4000-8000-000000000001','1a590000-0000-4000-8000-000000000002','1a590000-0000-4000-8000-000000000003'),
  ('3a590000-0000-4000-8000-000000000002','2a590000-0000-4000-8000-000000000001','1a590000-0000-4000-8000-000000000002','1a590000-0000-4000-8000-000000000003'),
  ('3a590000-0000-4000-8000-000000000003','2a590000-0000-4000-8000-000000000001','1a590000-0000-4000-8000-000000000003','1a590000-0000-4000-8000-000000000002'),
  ('3a590000-0000-4000-8000-000000000004','2a590000-0000-4000-8000-000000000001','1a590000-0000-4000-8000-000000000003','1a590000-0000-4000-8000-000000000002');

create function pg_temp.qmaps_test_refuse_transfer_audit() returns trigger language plpgsql as $$
begin
  raise check_violation using message = 'Intentional audit failure';
end;
$$;
create trigger qmaps_test_refuse_transfer_audit before insert on public.admin_audit_logs for each row
  when (new.target_id = '3a590000-0000-4000-8000-000000000003') execute function pg_temp.qmaps_test_refuse_transfer_audit();

do $$ begin
  if has_function_privilege('anon','public.qmaps_decide_owner_transfer(uuid,text,text)','execute') then
    raise exception 'Anonymous execution allowed';
  end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','1a590000-0000-4000-8000-000000000002',true);
do $$ begin
  perform public.qmaps_decide_owner_transfer('3a590000-0000-4000-8000-000000000001','approved');
  raise exception 'Non-admin transfer allowed';
exception when insufficient_privilege then null;
end $$;

select set_config('request.jwt.claim.sub','1a590000-0000-4000-8000-000000000001',true);
do $$
declare
  listing uuid := '2a590000-0000-4000-8000-000000000001';
  new_owner uuid := '1a590000-0000-4000-8000-000000000003';
  actor uuid := '1a590000-0000-4000-8000-000000000001';
  approval uuid := '3a590000-0000-4000-8000-000000000001';
  stale uuid := '3a590000-0000-4000-8000-000000000002';
  broken_audit uuid := '3a590000-0000-4000-8000-000000000003';
  rejection uuid := '3a590000-0000-4000-8000-000000000004';
begin
  if public.qmaps_decide_owner_transfer(approval,'approved','  Reçu vérifié  ') <> 'approved' then raise exception 'Approval not confirmed'; end if;
  if not exists (select 1 from public.businesses where id=listing and owner_user_id=new_owner and is_claimed)
    or not exists (select 1 from public.business_owner_transfer_requests where id=approval and status='approved' and admin_note='Reçu vérifié' and reviewed_by=actor)
    or not exists (select 1 from public.admin_audit_logs where target_id=approval and action='owner_transfer_approved' and admin_user_id=actor) then
    raise exception 'Approval did not commit ownership, status and audit';
  end if;
  if public.qmaps_decide_owner_transfer(approval,'approved') <> 'stale' then raise exception 'Duplicate decision was not refused'; end if;
  if public.qmaps_decide_owner_transfer(stale,'approved') <> 'stale'
    or not exists (select 1 from public.business_owner_transfer_requests where id=stale and status='pending') then raise exception 'Stale owner changed transfer'; end if;
  begin
    perform public.qmaps_decide_owner_transfer(broken_audit,'approved');
    raise exception 'Audit failure was ignored';
  exception when check_violation then null;
  end;
  if not exists (select 1 from public.businesses where id=listing and owner_user_id=new_owner)
    or not exists (select 1 from public.business_owner_transfer_requests where id=broken_audit and status='pending') then
    raise exception 'Audit failure did not roll back ownership and status';
  end if;
  if public.qmaps_decide_owner_transfer(rejection,'rejected') <> 'rejected' then raise exception 'Rejection not confirmed'; end if;
  if not exists (select 1 from public.business_owner_transfer_requests where id=rejection and status='rejected' and reviewed_by=actor)
    or not exists (select 1 from public.admin_audit_logs where target_id=rejection and action='owner_transfer_rejected')
    or not exists (select 1 from public.businesses where id=listing and owner_user_id=new_owner) then
    raise exception 'Rejection changed ownership or lacked receipt';
  end if;
  if (select count(*) from public.admin_audit_logs where target_id in (approval,stale,broken_audit,rejection)) <> 2 then
    raise exception 'Unexpected or repeated audit receipt';
  end if;
end $$;
rollback;
