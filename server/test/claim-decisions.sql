\set ON_ERROR_STOP on
begin;

-- Extend only the disposable claim fixture. Use a shared decision timestamp
-- so the UUID tie-break and omitted first record are both deterministic.
insert into public.businesses (id,name,address,city,is_active,is_claimed,owner_user_id,status) values
  ('f3540000-0000-4000-8000-000000000101', E'  Atelier\t de recette  ', 'Rue fictive', 'Laval', true,true,
    'f3000000-0000-4000-8000-000000000013','open'),
  ('f3540000-0000-4000-8000-000000000102','Fiche inactive de recette','Rue fictive','Laval',false,false,null,'open'),
  ('f3540000-0000-4000-8000-000000000103','Fiche masquée de recette','Rue fictive','Laval',true,false,null,'hidden');

insert into public.business_claim_requests
  (id,business_id,user_id,status,contact_name,business_email,message,admin_note,reviewed_by,reviewed_at)
select ('f3540000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
  (case n when 25 then 'f3540000-0000-4000-8000-000000000102' when 24 then 'f3540000-0000-4000-8000-000000000103'
    else 'f3540000-0000-4000-8000-000000000101' end)::uuid,
  'f3000000-0000-4000-8000-000000000013',case when n=26 then 'approved' else 'rejected' end,
  'Contact privé de recette','historique@example.invalid','Pièce privée de recette','Note interne de recette',
  'f3000000-0000-4000-8000-000000000010',now()+interval '1 day'
from generate_series(1,26) n;

insert into public.business_claim_requests
  (id,business_id,user_id,status,contact_name,business_email,message,reviewed_by,reviewed_at,resolution_reason)
values
  ('f3540000-0000-4000-8000-000000000040','f3540000-0000-4000-8000-000000000101',
    'f3000000-0000-4000-8000-000000000013','rejected','Autre dossier','historique@example.invalid',
    'Pièce privée de recette','f3000000-0000-4000-8000-000000000014',now()+interval '2 days',null),
  ('f3540000-0000-4000-8000-000000000041','f3540000-0000-4000-8000-000000000101',
    'f3000000-0000-4000-8000-000000000013','rejected','Dossier remplacé','historique@example.invalid',
    'Pièce privée de recette',null,null,'superseded');
commit;
