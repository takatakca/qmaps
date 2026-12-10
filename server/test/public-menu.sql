\set ON_ERROR_STOP on
\if :{?menu_permissions_only}
-- Run separately against the migrated disposable DB, after the HTTP red stage.
do $proof$
declare
  reader regprocedure := to_regprocedure('public.qmaps_public_place_menu(uuid,boolean)');
begin
  if reader is null then raise exception 'Public menu helper missing'; end if;
  if not has_function_privilege('anon', reader, 'EXECUTE')
     or not has_function_privilege('authenticated', reader, 'EXECUTE')
     or exists (
       select 1 from pg_proc p
       cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
       where p.oid=reader and a.privilege_type='EXECUTE' and a.grantee<>p.proowner
         and a.grantee not in (select oid from pg_roles where rolname in ('anon','authenticated'))
     ) then
    raise exception 'Public menu function grant differs from the explicit reader allowlist';
  end if;
  if exists (
    select 1 from (values ('anon'),('authenticated'),('qmaps_gateway')) roles(name)
    where has_any_column_privilege(roles.name,'public.business_menu_items','SELECT,INSERT,UPDATE,REFERENCES')
       or has_table_privilege(roles.name,'public.business_menu_items','DELETE,TRUNCATE,TRIGGER')
  ) then
    raise exception 'Public menu route grants direct access to Classic menu rows';
  end if;
end
$proof$;
\quit
\endif

\if :{?menu_owner_token_hash}
\else
  \echo 'Supply the disposable menu owner session hash'
  \quit 3
\endif
\if :{?menu_admin_token_hash}
\else
  \echo 'Supply the disposable menu admin session hash'
  \quit 3
\endif
\if :{?menu_blocker_token_hash}
\else
  \echo 'Supply the disposable menu blocker session hash'
  \quit 3
\endif

-- Isolated standalone recipe only. Session hashes belong to unique test actors.
begin;
insert into auth.users (id,raw_user_meta_data) values
  ('f3590000-0000-4000-8000-000000000091','{"display_name":"Menu QA Owner"}'),
  ('f3590000-0000-4000-8000-000000000092','{"display_name":"Menu QA Admin"}'),
  ('f3590000-0000-4000-8000-000000000093','{"display_name":"Menu QA Consumer"}');
insert into qmaps_private.accounts (user_id,handle,password_hash,recovery_hash)
select u.id,'qa-menu-'||right(u.id::text,4),repeat('0',32)||':'||repeat('0',128),repeat('0',64)
from auth.users u where u.id in (
  'f3590000-0000-4000-8000-000000000091','f3590000-0000-4000-8000-000000000092',
  'f3590000-0000-4000-8000-000000000093'
);
insert into public.user_roles (user_id,role) values ('f3590000-0000-4000-8000-000000000092','admin');
insert into qmaps_private.sessions (token_hash,user_id,expires_at) values
  (:'menu_owner_token_hash','f3590000-0000-4000-8000-000000000091',now()+interval '1 hour'),
  (:'menu_admin_token_hash','f3590000-0000-4000-8000-000000000092',now()+interval '1 hour'),
  (:'menu_blocker_token_hash','f3590000-0000-4000-8000-000000000093',now()+interval '1 hour');

insert into public.businesses (id,name,address,city,status,is_open,is_active,is_claimed,owner_user_id) values
  ('f3590000-0000-4000-8000-000000000001','Menu QA actif','1 rue fictive','Laval','open',true,true,true,
   'f3590000-0000-4000-8000-000000000091'),
  ('f3590000-0000-4000-8000-000000000002','Menu QA saisonnier','2 rue fictive','Laval','seasonal',false,true,false,null),
  ('f3590000-0000-4000-8000-000000000003','Menu QA masqué','3 rue fictive','Laval','hidden',false,false,true,
   'f3590000-0000-4000-8000-000000000091'),
  ('f3590000-0000-4000-8000-000000000004','Menu QA vide','4 rue fictive','Laval','open',true,true,false,null),
  ('f3590000-0000-4000-8000-000000000005','Menu QA long','5 rue fictive','Laval','open',true,true,false,null);
insert into qmaps_private.publisher_blocks (viewer,publisher,label)
values ('f3590000-0000-4000-8000-000000000093','f3590000-0000-4000-8000-000000000091','Éditeur de recette');

-- The stock example is installed by ops/self-host/install.sh. Do not rename it.
do $proof$
begin
  if not exists (select 1 from public.businesses b
    where b.id='a9bf0001-0000-4000-8000-000000000003' and b.is_active
      and public.qmaps_is_demo_place(b.id,b.name)) then
    raise exception 'Expected the existing standalone synthetic demo listing';
  end if;
end
$proof$;

insert into public.business_menu_items
(id,business_id,name,description,category,price_cents,currency,photo_url,is_available,sort_order) values
  ('f3590000-0000-4000-8000-000000000101','f3590000-0000-4000-8000-000000000001',
    'Assiette de recette','Servie avec légumes.','Repas',1234,'USD','https://images.example.invalid/menu-photo',true,10),
  ('f3590000-0000-4000-8000-000000000102','f3590000-0000-4000-8000-000000000001',
    'Eau de recette',null,'Repas',0,'CAD',null,true,10),
  ('f3590000-0000-4000-8000-000000000103','f3590000-0000-4000-8000-000000000001',
    'Plat sans prix',null,null,null,'CAD',null,true,20),
  ('f3590000-0000-4000-8000-000000000104','f3590000-0000-4000-8000-000000000001',
    'Plat non public','Ne jamais exposer cet article.','Repas',89,'CAD',null,false,0),
  ('f3590000-0000-4000-8000-000000000105','f3590000-0000-4000-8000-000000000001',
    'Plat à prix non confirmé',null,null,455,'??',null,true,30),
  ('f3590000-0000-4000-8000-000000000106','f3590000-0000-4000-8000-000000000002',
    'Menu de l’autre fiche','Disponible en saison.','Menu',401,'CAD',null,true,0),
  ('f3590000-0000-4000-8000-000000000107','f3590000-0000-4000-8000-000000000003',
    'Menu d’une fiche masquée',null,null,403,'CAD',null,true,0),
  ('f3590000-0000-4000-8000-000000000108','a9bf0001-0000-4000-8000-000000000003',
    'Menu de l’exemple',null,null,404,'CAD',null,true,0),
  ('f3590000-0000-4000-8000-000000000109','f3590000-0000-4000-8000-000000000004',
    'Menu indisponible',null,null,505,'CAD',null,false,0),
  ('f3590000-0000-4000-8000-000000000110','f3590000-0000-4000-8000-000000000004',
    '   ',null,null,510,'CAD',null,true,1);

-- Deliberately exceed the public cap. Sort order differs from identifier order
-- to catch a query that limits before applying the stored order.
insert into public.business_menu_items
(id,business_id,name,category,price_cents,currency,is_available,sort_order)
select ('f3590000-0000-4000-8000-'||lpad((300-n)::text,12,'0'))::uuid,
  'f3590000-0000-4000-8000-000000000005','Article '||lpad(n::text,2,'0'),'Assiettes',n,'CAD',true,n
from generate_series(1,67) n;
commit;
