\set ON_ERROR_STOP on
begin;
do $$
declare
  admin_id uuid := gen_random_uuid();
  client_id uuid := gen_random_uuid();
  merchant_id uuid := gen_random_uuid();
  case_id uuid;
  merchant_case uuid;
  listing uuid;
  flag uuid;
  legacy_publisher_report uuid;
begin
  insert into auth.users(id) values(admin_id),(client_id),(merchant_id);
  insert into public.user_roles(user_id,role) values(admin_id,'admin');
  insert into qmaps_private.accounts values
    (client_id,'qa-closure-'||client_id,'test','test'),(merchant_id,'qa-closure-'||merchant_id,'test','test');
  insert into qmaps_private.sessions values('qa-closure-'||client_id,client_id,now()+interval '1 day');
  perform set_config('qmaps.user_id', client_id::text, true);
  select id into strict case_id from public.qmaps_account_closure('request');
  perform set_config('qmaps.user_id', merchant_id::text, true);
  insert into public.businesses(name,city,address,owner_user_id) values('Essai fermeture', 'Laval', 'Fictif', merchant_id) returning id into listing;
  select id into strict merchant_case from public.qmaps_account_closure('request');
  perform set_config('qmaps.user_id', admin_id::text, true);
  -- Exercise reporter and administrator against the same record.
  perform set_config('qmaps.user_id',client_id::text,true);
  if not public.qmaps_report_listing(listing,'business','Essai du traitement') then raise exception 'Could not report listing'; end if;
  select id into strict flag from public.reports where reporter_user_id=client_id and target_id=listing;
  -- Historical inserts retain the original shape and have no inferred source.
  insert into public.reports(reporter_user_id,target_type,target_id,reason,details)
    values(admin_id,'user',merchant_id,'other','Signalement historique') returning id into legacy_publisher_report;
  if has_column_privilege('authenticated','public.reports','source_business_id','SELECT')
     or has_column_privilege('anon','public.reports','source_business_id','SELECT')
     or has_function_privilege('anon','public.qmaps_console_listing_reports()','EXECUTE') then
    raise exception 'Publisher report source must not have direct member or guest reads';
  end if;
  begin
    perform public.qmaps_console_listing_reports();
    raise exception 'A non-admin could read the private listing report queue';
  exception when insufficient_privilege then
    null;
  end;
  perform set_config('qmaps.user_id',admin_id::text,true);
  if not exists(select 1 from public.qmaps_console_listing_reports() r where r.id=legacy_publisher_report
    and r.target_type='user' and r.target_id=merchant_id and r.source_business_id is null) then
    raise exception 'Historical publisher report missing or incorrectly attributed';
  end if;
  if not public.qmaps_moderate_listing(flag,'hide') then raise exception 'Could not resolve report'; end if;
  if exists(select 1 from public.businesses where id=listing and is_active) then raise exception 'Reported listing still visible'; end if;
  -- The moderation audit may need manual retention processing. Test closure on a clean reporter identity.
  update public.reports set reporter_user_id=gen_random_uuid() where id=flag;
  if not public.qmaps_start_closure(merchant_case) or not public.qmaps_start_closure(case_id) then raise exception 'Cases not claimed'; end if;
  if public.qmaps_finish_closure(merchant_case) <> 'review_required' then raise exception 'Merchant data not held'; end if;
  -- Synthetic linked records must block erasure without altering identity or audit state.
  create table public.qmaps_qa_closure_link_fixture (participant_id uuid not null);
  insert into public.qmaps_qa_closure_link_fixture values(client_id);
  if public.qmaps_finish_closure(case_id) <> 'review_required' then
    raise exception 'Linked participant data did not block closure';
  end if;
  if not exists(select 1 from auth.users where id=client_id)
     or not exists(select 1 from qmaps_private.sessions where user_id=client_id)
     or not exists(select 1 from public.account_deletion_requests where id=case_id and status='processing') then
    raise exception 'Blocked closure altered identity, access or status';
  end if;
  delete from public.qmaps_qa_closure_link_fixture where participant_id=client_id;
  -- A removed listing keeps a tombstone against replay, but the account’s
  -- verified erasure must remove that receipt without manual action.
  insert into qmaps_private.place_creation_requests(user_id,request_id,payload_hash,name,city)
    values (client_id,gen_random_uuid(),repeat('a',64),'Fiche anciennement créée','Laval');
  if has_table_privilege('authenticated','qmaps_private.place_creation_requests','SELECT')
     or has_table_privilege('anon','qmaps_private.place_creation_requests','SELECT') then
    raise exception 'Creation receipts must remain private to the gateway';
  end if;
  if public.qmaps_finish_closure(case_id) <> 'completed' or public.qmaps_finish_closure(case_id) <> 'completed' then raise exception 'Close or retry failed'; end if;
  if exists(select 1 from auth.users where id=client_id) or exists(select 1 from qmaps_private.accounts where user_id=client_id)
     or exists(select 1 from qmaps_private.sessions where user_id=client_id) or exists(select 1 from public.profiles where id=client_id)
     or exists(select 1 from qmaps_private.place_creation_requests where user_id=client_id)
     then raise exception 'Identity or access survived deletion'; end if;
  if (select count(*) from qmaps_closure_private.erasure_attestations where request_id=case_id and user_id=client_id and evidence_ref='standalone:qmaps_finish_closure') <> 1
     or exists(select 1 from qmaps_closure_private.erasure_attestations where request_id=merchant_case) then
    raise exception 'Missing, duplicate or premature standalone attestation';
  end if;
  begin
    update public.account_deletion_requests set status='processing' where id=case_id;
    raise exception 'Completed standalone request reopened';
  exception when check_violation then null; end;
  begin
    update public.account_deletion_requests set processed_by=gen_random_uuid() where id=case_id;
    raise exception 'Completed standalone receipt actor changed';
  exception when check_violation then null; end;
  update public.account_deletion_requests set internal_note='synthetic note after completion' where id=case_id;
  if not exists(select 1 from public.account_deletion_requests where id=case_id and status='completed' and internal_note='synthetic note after completion') or
    (select count(*) from public.account_deletion_request_events where request_id=case_id) <> 3 then raise exception 'Missing audit history'; end if;
end
$$;
rollback;
