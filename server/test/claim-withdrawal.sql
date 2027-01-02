\set ON_ERROR_STOP on
begin;

do $test$
declare linked_reader regprocedure := 'public.qmaps_read_place_claim_withdrawal_by_submission(uuid,uuid,uuid)';
begin
  if has_function_privilege('anon',linked_reader,'EXECUTE')
    or has_function_privilege('qmaps_gateway',linked_reader,'EXECUTE')
    or not has_function_privilege('authenticated',linked_reader,'EXECUTE') then
    raise exception 'Unexpected grants on the linked withdrawal reader';
  end if;
end;
$test$;

-- The existing claim fixture already creates this non-admin applicant.
insert into qmaps_private.sessions (token_hash,user_id,expires_at)
values (:'withdrawal_applicant_token_hash','f3000000-0000-4000-8000-000000000013',now()+interval '1 hour');

insert into public.businesses (id,name,address,city,is_active,is_claimed,owner_user_id) values
  ('f3570000-0000-4000-8000-000000000001','Retrait QA actuel','Rue de recette','Laval',true,false,null),
  ('f3570000-0000-4000-8000-000000000002','Retrait QA simultané','Rue de recette','Laval',true,false,null),
  ('f3570000-0000-4000-8000-000000000003','Retrait QA fiche masquée','Rue de recette','Laval',false,false,null);

-- Both old unkeyed requests must remain withdrawable by their persisted row
-- identity. The second has already disappeared from the public directory.
insert into public.business_claim_requests (id,business_id,user_id,contact_name,business_email,message) values
  ('f3570000-0000-4000-8000-000000000101','f3570000-0000-4000-8000-000000000001',
    'f3000000-0000-4000-8000-000000000013','Contact de recette','withdrawal@example.invalid','Preuve privée synthétique.'),
  ('f3570000-0000-4000-8000-000000000103','f3570000-0000-4000-8000-000000000003',
    'f3000000-0000-4000-8000-000000000013','Contact de recette','withdrawal@example.invalid','Preuve privée synthétique.');
commit;
