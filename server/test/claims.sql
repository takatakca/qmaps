\set ON_ERROR_STOP on
\if :{?claims_admin_token_hash}
\else
  \echo 'Supply the disposable claim-fixture admin session hash'
  \quit 3
\endif

-- Synthetic accounts and listings used only by the standalone PostgreSQL job.
begin;
insert into auth.users (id,raw_user_meta_data) values
  ('f3000000-0000-4000-8000-000000000010','{"display_name":"Claim QA Admin"}'),
  ('f3000000-0000-4000-8000-000000000012','{"display_name":"Claim QA Owner"}'),
  ('f3000000-0000-4000-8000-000000000013','{"display_name":"Claim QA Applicant"}');
insert into qmaps_private.accounts (user_id,handle,password_hash,recovery_hash)
select u.id,'qa-claims-'||right(u.id::text,4),repeat('0',32)||':'||repeat('0',128),repeat('0',64)
from auth.users u where u.id in (
  'f3000000-0000-4000-8000-000000000010', 'f3000000-0000-4000-8000-000000000012',
  'f3000000-0000-4000-8000-000000000013');
insert into public.user_roles (user_id,role) values ('f3000000-0000-4000-8000-000000000010','admin');
insert into qmaps_private.sessions (token_hash,user_id,expires_at)
values (:'claims_admin_token_hash', 'f3000000-0000-4000-8000-000000000010', now()+interval '1 hour');
insert into public.businesses (id, name, address, city, is_active, is_claimed, owner_user_id, attributes) values
  ('f3000000-0000-4000-8000-000000000001','QA FLEXS claim race','1 rue Fictive','Gatineau',true,false,null,
    '{"qmaps_directory_import":{"source":"rbq","licence":"CC-BY-4.0","external_id":"RBQ-claim-1","internal_note":"not public"}}'),
  ('f3000000-0000-4000-8000-000000000002','QA rejected claim','2 rue Fictive','Gatineau',true,false,null,'{}'),
  ('f3000000-0000-4000-8000-000000000003','QA self-approved claim','3 rue Fictive','Gatineau',true,false,null,'{}'),
  ('f3000000-0000-4000-8000-000000000004','QA occupied claim','4 rue Fictive','Gatineau',true,true,'f3000000-0000-4000-8000-000000000012','{}'),
  ('f3000000-0000-4000-8000-000000000005','QA inactive claim','5 rue Fictive','Gatineau',false,false,null,'{}'),
  ('f3000000-0000-4000-8000-000000000006','QA previously claimed','6 rue Fictive','Gatineau',true,true,null,'{}');
-- Legacy rows can have a directory status that disagrees with is_active.
insert into public.businesses (id,name,address,city,is_active,is_open,status) values
  ('f3000000-0000-4000-8000-000000000030','QA définitivement fermé','30 rue Fictive','Gatineau',true,false,'permanently_closed'),
  ('f3000000-0000-4000-8000-000000000031','QA temporairement fermé','31 rue Fictive','Gatineau',true,false,'temporarily_closed'),
  ('f3000000-0000-4000-8000-000000000032','QA suivi de fermeture','32 rue Fictive','Gatineau',true,true,'open'),
  ('f3000000-0000-4000-8000-000000000033','QA retrait après fermeture','33 rue Fictive','Gatineau',true,true,'open'),
  ('f3000000-0000-4000-8000-000000000034','QA statut masqué','34 rue Fictive','Gatineau',true,false,'hidden');
-- A rejected address edit must leave the map pin intact after approval.
update public.businesses set latitude=45.476, longitude=-75.701
  where id='f3000000-0000-4000-8000-000000000031';
-- A storefront may have both public news and a separate shop action.
insert into public.business_content (id,business_id,kind,title,body,link_url,is_published) values
  ('f3000000-0000-4000-8000-000000000020','f3000000-0000-4000-8000-000000000004','post',
   'Actualité QA précédente','Première publication.',null,true),
  ('f3000000-0000-4000-8000-000000000021','f3000000-0000-4000-8000-000000000004','post',
   'Actualité QA récente','Deuxième publication.','https://example.invalid/menu-du-jour',true),
  ('f3000000-0000-4000-8000-000000000022','f3000000-0000-4000-8000-000000000004','post',
   'Brouillon QA','Ce contenu ne doit pas être public.','https://example.invalid/brouillon-non-publie',false),
  ('f3000000-0000-4000-8000-000000000023','f3000000-0000-4000-8000-000000000004','action',
   'Bouton boutique QA','Ce bouton n’est pas une actualité.','https://example.invalid/store',true),
  ('f3000000-0000-4000-8000-000000000024','f3000000-0000-4000-8000-000000000001','action',
   'Brouillon de bouton QA','Ne pas afficher ce brouillon.','https://example.invalid/draft-store',false);
-- Unpublished menu content follows the listing when the claim is approved.
insert into public.business_menu_items (id,business_id,name,price_cents,currency,is_available) values
  ('f3000000-0000-4000-8000-000000000025','f3000000-0000-4000-8000-000000000001',
   'Brouillon du menu QA',825,'CAD',false);
insert into public.business_claim_requests (id,business_id,user_id,contact_name,business_email,message) values
  ('f3000000-0000-4000-8000-000000000011','f3000000-0000-4000-8000-000000000004',
   'f3000000-0000-4000-8000-000000000013','QA applicant', 'qa-claim@example.invalid','Owner assigned after the initial claim request.'),
  ('f3000000-0000-4000-8000-000000000016','f3000000-0000-4000-8000-000000000005',
   'f3000000-0000-4000-8000-000000000013','QA inactive applicant','qa-inactive@example.invalid','Listing hidden after the initial claim request.');
-- A historical approval remains intact even though this synthetic listing now belongs to a different account.
insert into public.business_claim_requests (id,business_id,user_id,status,contact_name,business_email,message,reviewed_at) values
  ('f3000000-0000-4000-8000-000000000015','f3000000-0000-4000-8000-000000000004',
   'f3000000-0000-4000-8000-000000000010','approved','QA former owner','qa-former-owner@example.invalid',
   'Original verified request before the synthetic reassignment.',now()-interval '1 day');
commit;

-- The candidate queue must be readable in a read-only transaction without
-- dropping pending requests or altering what older API images can read.
begin read only;
set local role authenticated;
select set_config('qmaps.user_id','f3000000-0000-4000-8000-000000000010',true);
do $test$
begin
  if (select jsonb_agg(to_jsonb(q) order by q."createdAt",q.id) from public.qmaps_pending_place_claims() q)
    is distinct from
    (select jsonb_agg(to_jsonb(q)-'approvalAvailable' order by q."createdAt",q.id)
      from public.qmaps_pending_place_claims_with_availability() q) then
    raise exception 'Approval availability changed the historical queue';
  end if;
  if (select count(*) from public.qmaps_pending_place_claims_with_availability() q
      where q.id in ('f3000000-0000-4000-8000-000000000011','f3000000-0000-4000-8000-000000000016')
        and q."approvalAvailable" is false) <> 2 then
    raise exception 'Occupied and inactive listings are not eligible for approval';
  end if;
end
$test$;
rollback;

-- Validate the generated database permissions without changing the fixtures
-- that the HTTP integration test will subsequently use.
begin;
set local role anon;
do $test$
begin
  if has_table_privilege('public.business_claim_requests','SELECT')
    or has_function_privilege('public.qmaps_own_place_claim_history(uuid)','EXECUTE')
    or has_function_privilege('public.qmaps_place_claim_status(uuid)','EXECUTE')
    or has_function_privilege('public.qmaps_read_place_claim_decision(uuid)','EXECUTE')
    or has_function_privilege('public.qmaps_read_place_claim_submission(uuid,uuid)','EXECUTE')
    or has_function_privilege('qmaps_gateway','public.qmaps_read_place_claim_submission(uuid,uuid)','EXECUTE')
    or has_function_privilege('public.qmaps_submit_place_claim(uuid,text,text,text)','EXECUTE')
    or has_function_privilege('public.qmaps_pending_place_claims()','EXECUTE')
    or has_function_privilege('public.qmaps_pending_place_claims_with_availability()','EXECUTE')
    or has_function_privilege('public.qmaps_decide_place_claim(uuid,text,boolean)','EXECUTE') then
    raise exception 'Anonymous grants expose native claims';
  end if;
end
$test$;
reset role;

set local role authenticated;
select set_config('qmaps.user_id','f3000000-0000-4000-8000-000000000013',true);
do $test$
declare target uuid := 'f3000000-0000-4000-8000-000000000001';
begin
  if public.qmaps_place_claim_status(target) <> 'none' then raise exception 'Unexpected initial status'; end if;
  if public.qmaps_submit_place_claim(target,'QA applicant','qa-user@example.invalid','Verified business details will follow.') is distinct from 'pending' then
    raise exception 'Initial submission was not accepted';
  end if;
  if public.qmaps_submit_place_claim(target,' QA applicant ',' qa-user@example.invalid ',' Verified business details will follow. ') is distinct from 'pending' then
    raise exception 'Identical normalized submission was not idempotent';
  end if;
  if public.qmaps_submit_place_claim(target,'Retry spoof','retry@example.invalid','This retry must preserve original details.') is distinct from 'conflict' then
    raise exception 'Changed submission was incorrectly confirmed';
  end if;
  if public.qmaps_place_claim_status(target) <> 'pending' or
     exists (select 1 from public.businesses b where b.id=target and (b.owner_user_id is not null or b.is_claimed)) then
     raise exception 'Request itself changed listing ownership';
  end if;

  begin
    perform r.business_email from public.business_claim_requests r where r.business_id=target;
    raise exception 'Direct applicant table read succeeded';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.business_claim_requests (business_id,user_id,contact_name,business_email)
    values (target,'f3000000-0000-4000-8000-000000000012','Spoof','spoof@example.invalid');
    raise exception 'Direct cross-user claim write succeeded';
  exception when insufficient_privilege then null; end;
  begin
    perform 1 from public.qmaps_pending_place_claims();
    raise exception 'Non-admin retrieved the queue';
  exception when insufficient_privilege then null; end;
  begin
    perform 1 from public.qmaps_pending_place_claims_with_availability();
    raise exception 'Non-admin retrieved approval eligibility';
  exception when insufficient_privilege then null; end;
  begin
    perform public.qmaps_decide_place_claim('f3000000-0000-4000-8000-000000000011','approve',true);
    raise exception 'Non-admin attempted approval';
  exception when insufficient_privilege then null; end;
end
$test$;

select set_config('qmaps.user_id','f3000000-0000-4000-8000-000000000012',true);
do $test$
begin
  if public.qmaps_place_claim_status('f3000000-0000-4000-8000-000000000001') <> 'none' then
    raise exception 'Another applicant saw a claim';
  end if;
end
$test$;

select set_config('qmaps.user_id','f3000000-0000-4000-8000-000000000010',true);
do $test$
declare target uuid := 'f3000000-0000-4000-8000-000000000001';
  occupied_claim uuid := 'f3000000-0000-4000-8000-000000000011'; claim_id uuid;
begin
  if (select count(*) from public.qmaps_pending_place_claims() q where q."placeId"=target) <> 1 then
    raise exception 'Duplicate native requests';
  end if;
  select q.id into strict claim_id from public.qmaps_pending_place_claims() q
    where q."placeId"=target and q.email='qa-user@example.invalid' and q."contactName"='QA applicant';
  if (select q."approvalAvailable" from public.qmaps_pending_place_claims_with_availability() q
      where q.id=claim_id) is not true then
    raise exception 'An eligible non-self claim was not made available';
  end if;
  begin
    perform public.qmaps_decide_place_claim(claim_id,'approve',false);
    raise exception 'Approval without confirmation succeeded';
  exception when check_violation then null; end;
  if public.qmaps_decide_place_claim(occupied_claim,'approve',true) <> 'conflict'
    or public.qmaps_decide_place_claim(claim_id,'approve',true) <> 'approved' then
    raise exception 'Approved an already owned listing or failed to verify an unowned listing';
  end if;
end
$test$;
reset role;

do $test$
declare target uuid := 'f3000000-0000-4000-8000-000000000001'; accepted_request uuid;
  applicant uuid := 'f3000000-0000-4000-8000-000000000013';
  submission uuid := 'f3000000-0000-4000-8000-000000000100';
  listing_status text;
  expected_confirmation boolean;
begin
  if not exists (
    select 1 from public.business_claim_requests q join public.businesses b on b.id=q.business_id
    where b.id=target and q.status='approved' and b.is_claimed
      and b.owner_user_id=q.user_id and q.user_id='f3000000-0000-4000-8000-000000000013'
      and q.reviewed_by='f3000000-0000-4000-8000-000000000010' and q.reviewed_at is not null
      and b.attributes->'qmaps_directory_import'=
        '{"source":"rbq","licence":"CC-BY-4.0","external_id":"RBQ-claim-1","internal_note":"not public"}'
  ) or not exists (
    select 1 from public.businesses b
    where b.id='f3000000-0000-4000-8000-000000000004'
      and b.is_claimed and b.owner_user_id='f3000000-0000-4000-8000-000000000012'
  ) then raise exception 'Invalid approval, reviewer, ownership or provenance'; end if;

  select id into strict accepted_request from public.business_claim_requests where business_id=target and status='approved';
  perform set_config('qmaps.user_id','f3000000-0000-4000-8000-000000000010',true);
  if public.qmaps_place_claim_state('f3000000-0000-4000-8000-000000000004') <> 'approved' then
    raise exception 'The historical approval must remain available to the original applicant';
  end if;
  if not exists(select 1 from public.qmaps_read_place_claim_decision(accepted_request)
    where status='approved' and "decidedByViewer" and "attributionConfirmed") then
    raise exception 'Receipt should confirm an active assignment by the current reviewer';
  end if;
  update auth.users set deleted_at=now() where id=applicant;
  if not exists(select 1 from public.qmaps_read_place_claim_decision(accepted_request)
    where status='approved' and "decidedByViewer" and not "attributionConfirmed") then
    raise exception 'Receipt must keep the decision without confirming a disabled owner';
  end if;
  update auth.users set deleted_at=null where id=applicant;
  if not exists(select 1 from public.qmaps_read_place_claim_decision(accepted_request)
    where status='approved' and "decidedByViewer" and "attributionConfirmed") then
    raise exception 'Receipt should confirm the assignment when its account is active again';
  end if;
  -- Legacy rows can leave the directory while is_active stays true.
  for listing_status, expected_confirmation in values
      ('hidden',false), ('permanently_closed',false), ('temporarily_closed',true), ('seasonal',true), ('open',true)
  loop
    update public.businesses set status=listing_status,is_open=(listing_status='open') where id=target;
    -- Only the applicant has an existing claim on this listing.
    if public.qmaps_place_claim_state(target) is distinct from
        (case when expected_confirmation then 'none' else 'not_found' end) then
      raise exception 'Wrong claim status for a non-applicant on listing status %', listing_status;
    end if;
    perform set_config('qmaps.user_id',applicant::text,true);
    if public.qmaps_place_claim_state(target) is distinct from 'approved' then
      raise exception 'Lost private approval on listing status %', listing_status;
    end if;
    perform set_config('qmaps.user_id','f3000000-0000-4000-8000-000000000010',true);
    if not exists(select 1 from public.qmaps_read_place_claim_decision(accepted_request)
      where status='approved' and "decidedByViewer" and "attributionConfirmed"=expected_confirmation) then
      raise exception 'Wrong current attribution or lost approval for listing status %', listing_status;
    end if;
  end loop;
  update public.businesses set is_active=false where id=target;
  if not exists(select 1 from public.qmaps_read_place_claim_decision(accepted_request)
    where status='approved' and "decidedByViewer" and not "attributionConfirmed") then
    raise exception 'Receipt must not confirm an inactive assignment';
  end if;
  update public.business_claim_requests set submission_id=submission where id=accepted_request;
  perform set_config('qmaps.user_id','f3000000-0000-4000-8000-000000000013',true);
  if public.qmaps_read_place_claim_submission(target,submission) is distinct from 'approved' then
    raise exception 'Claimant cannot read their exact receipt after hiding';
  end if;
  update public.businesses set is_active=true,owner_user_id='f3000000-0000-4000-8000-000000000012' where id=target;
  perform set_config('qmaps.user_id','f3000000-0000-4000-8000-000000000012',true);
  if public.qmaps_read_place_claim_submission(target,submission) is not null then
    raise exception 'Current listing owner saw a different claimant''s receipt';
  end if;
  perform set_config('qmaps.user_id','f3000000-0000-4000-8000-000000000010',true);
  if not exists(select 1 from public.qmaps_read_place_claim_decision(accepted_request)
    where status='approved' and "decidedByViewer" and not "attributionConfirmed") then
    raise exception 'Receipt must not confirm an assignment that has changed owner';
  end if;
  update public.businesses set owner_user_id=applicant where id=target;
  delete from qmaps_private.accounts where user_id=applicant;
  if not exists(select 1 from public.qmaps_read_place_claim_decision(accepted_request)
    where status='approved' and "decidedByViewer" and not "attributionConfirmed") then
    raise exception 'Receipt must not confirm an assignment without an independent account';
  end if;
  perform set_config('qmaps.user_id','',true);
  begin
    perform public.qmaps_read_place_claim_submission(target,submission);
    raise exception 'Caller without an account read a receipt';
  exception when insufficient_privilege then null; end;
end
$test$;
rollback;

\if :{?claims_other_admin_token_hash}
-- The second reviewer is only for the live HTTP receipt, not an owner fixture.
begin;
insert into auth.users(id,raw_user_meta_data) values
  ('f3000000-0000-4000-8000-000000000014','{"display_name":"Claim QA Other Reviewer"}');
insert into qmaps_private.accounts(user_id,handle,password_hash,recovery_hash) values
  ('f3000000-0000-4000-8000-000000000014','qa-claims-0014',repeat('0',32)||':'||repeat('0',128),repeat('0',64));
insert into public.user_roles(user_id,role) values ('f3000000-0000-4000-8000-000000000014','admin');
insert into qmaps_private.sessions(token_hash,user_id,expires_at) values
  (:'claims_other_admin_token_hash','f3000000-0000-4000-8000-000000000014',now()+interval '1 hour');
commit;
\endif

-- The claimant may find the exact history even after a listing is masked.
-- Existing account indexes suffice to paginate the review history.
begin;
insert into public.businesses(id,name,address,city)
select ('f4000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'Fiche de suivi '||n,'Fictif','Ville de recette'
from generate_series(1,21) n;
insert into public.business_claim_requests(business_id,user_id,status,contact_name,business_email,message)
select ('f4000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
  'f3000000-0000-4000-8000-000000000013','rejected','Nom privé','privé@example.invalid','Note privée'
from generate_series(1,21) n;
insert into public.business_claim_requests(business_id,user_id,status,contact_name,business_email,message,created_at)
values('f4000000-0000-4000-8000-000000000001','f3000000-0000-4000-8000-000000000013','pending',
       'Nom privé','privé@example.invalid','Note privée',now()-interval '1 day');
-- On the continuation page, legacy hidden and closed listings can still be active.
update public.businesses set status='hidden',is_open=false where id='f4000000-0000-4000-8000-000000000018';
update public.businesses set status='permanently_closed',is_open=false where id='f4000000-0000-4000-8000-000000000019';
update public.businesses set status='temporarily_closed',is_open=false where id='f4000000-0000-4000-8000-000000000020';
update public.businesses set status='seasonal',is_open=false where id='f4000000-0000-4000-8000-000000000021';
insert into qmaps_private.publisher_blocks(viewer,publisher,label)
values('f3000000-0000-4000-8000-000000000013','f3000000-0000-4000-8000-000000000012','Éditeur bloqué');
set local role authenticated;
select set_config('qmaps.user_id','f3000000-0000-4000-8000-000000000013',true);
do $test$
begin
  if public.qmaps_place_claim_state('f3000000-0000-4000-8000-000000000005') <> 'pending' then
    raise exception 'Existing exact hidden follow-up unavailable';
  end if;
  if (select count(*) from public.qmaps_own_place_claim_history(null)) <> 21 or
     (select count(*) from public.qmaps_own_place_claim_history('f4000000-0000-4000-8000-000000000018')) <> 3 then
    raise exception 'Claim history page or continuation incorrect';
  end if;
  if (select count(*) from public.qmaps_own_place_claim_history(null) h
      where h."placeId" in ('f3000000-0000-4000-8000-000000000004','f3000000-0000-4000-8000-000000000005')
        and h.name is null and h.status='pending') <> 2 then
    raise exception 'A hidden or blocked listing was disclosed or omitted from private history';
  end if;
  if (select count(*) from public.qmaps_own_place_claim_history(null) h
      where h."placeId"='f4000000-0000-4000-8000-000000000001' and h.status='pending'
        and h.name='Fiche de suivi 1') <> 1 then
    raise exception 'History disagrees with exact claim state or repeats a listing';
  end if;
  if (select count(*) from public.qmaps_own_place_claim_history('f4000000-0000-4000-8000-000000000017') h
      where h.status='rejected' and h."createdAt"=now() and (
        (h."placeId" in ('f4000000-0000-4000-8000-000000000018','f4000000-0000-4000-8000-000000000019')
          and h.name is null)
        or (h."placeId"='f4000000-0000-4000-8000-000000000020' and h.name='Fiche de suivi 20')
        or (h."placeId"='f4000000-0000-4000-8000-000000000021' and h.name='Fiche de suivi 21')
      )) <> 4 then
    raise exception 'Private claim history must retain decisions and only name directory-visible listings';
  end if;
end
$test$;
select set_config('qmaps.user_id','f3000000-0000-4000-8000-000000000012',true);
do $test$
begin
  if exists(select 1 from public.qmaps_own_place_claim_history(null)) then
    raise exception 'Claim history included a different account';
  end if;
end
$test$;
rollback;

-- A listing may leave the directory while a claim is waiting for review.
-- Keep the old receipts and decisions independently of new claim eligibility.
begin;
do $test$
declare
  applicant uuid := 'f3000000-0000-4000-8000-000000000013';
  reviewer uuid := 'f3000000-0000-4000-8000-000000000010';
  closed_place uuid := 'f3000000-0000-4000-8000-000000000030';
  keyed_place uuid := 'f3000000-0000-4000-8000-000000000032';
  legacy_place uuid := 'f3000000-0000-4000-8000-000000000033';
  receipt_key uuid := 'f3000000-0000-4000-8000-000000000036';
  keyed_claim uuid;
  legacy_claim uuid;
  test_name text := 'Demandeur de recette';
  test_email text := 'qa-closed@example.invalid';
  test_message text := 'Lien attesté avec le commerce de recette.';
begin
  perform set_config('qmaps.user_id',applicant::text,true);
  if public.qmaps_submit_place_claim(closed_place,test_name,test_email,test_message) is distinct from 'not_found'
    or public.qmaps_submit_place_claim_with_receipt(closed_place,test_name,test_email,test_message,receipt_key)
      is distinct from 'not_found'
    or exists (select 1 from public.business_claim_requests where business_id=closed_place) then
    raise exception 'A new request could be recorded for a permanently closed place';
  end if;
  if public.qmaps_submit_place_claim_with_receipt(keyed_place,test_name,test_email,test_message,receipt_key)
      is distinct from 'pending'
    or public.qmaps_submit_place_claim(legacy_place,test_name,test_email,test_message) is distinct from 'pending' then
    raise exception 'An open listing was unavailable';
  end if;
  select id into strict keyed_claim from public.business_claim_requests where business_id=keyed_place;
  select id into strict legacy_claim from public.business_claim_requests where business_id=legacy_place;
  update public.businesses set status='permanently_closed',is_open=false where id in (keyed_place,legacy_place);

  if public.qmaps_place_claim_state(keyed_place) is distinct from 'pending'
    or public.qmaps_read_place_claim_submission(keyed_place,receipt_key) is distinct from 'pending'
    or public.qmaps_submit_place_claim_with_receipt(keyed_place,test_name,test_email,test_message,receipt_key)
      is distinct from 'pending'
    or public.qmaps_submit_place_claim(legacy_place,test_name,test_email,test_message) is distinct from 'pending'
    or public.qmaps_read_place_claim_withdrawal(legacy_place,legacy_claim) is distinct from 'pending'
    or public.qmaps_withdraw_place_claim(legacy_place,legacy_claim,true) is distinct from 'withdrawn' then
    raise exception 'A pending receipt, original retry or withdrawal became unavailable after closure';
  end if;

  perform set_config('qmaps.user_id',reviewer::text,true);
  if (select q."approvalAvailable" from public.qmaps_pending_place_claims_with_availability() q
      where q.id=keyed_claim) is distinct from false
    or public.qmaps_decide_place_claim(keyed_claim,'approve',true) is distinct from 'conflict'
    or exists (select 1 from public.businesses where id=keyed_place and (owner_user_id is not null or is_claimed)) then
    raise exception 'Approval was allowed after permanent closure';
  end if;
  if public.qmaps_decide_place_claim(keyed_claim,'reject',true) is distinct from 'rejected'
    or public.qmaps_decide_place_claim(keyed_claim,'reject',true) is distinct from 'rejected' then
    raise exception 'Rejection and exact replays must remain available';
  end if;

  perform set_config('qmaps.user_id',applicant::text,true);
  if public.qmaps_place_claim_state(keyed_place) is distinct from 'rejected'
    or public.qmaps_read_place_claim_submission(keyed_place,receipt_key) is distinct from 'rejected' then
    raise exception 'The rejected claim receipt was lost';
  end if;
  update public.businesses set status='open',is_open=true where id=keyed_place;
  if public.qmaps_submit_place_claim(keyed_place,test_name,test_email,test_message) is distinct from 'pending' then
    raise exception 'A reopened listing did not accept a new request';
  end if;
end
$test$;
rollback;
