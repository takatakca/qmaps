\set ON_ERROR_STOP on

do $verify$
declare
  mismatch record;
begin
  with expected(role_name, relation, readable, insertable, deletable) as (values
    ('anon'::name, 'public.collections'::regclass,
      array['id','user_id','name','is_public','created_at'], array[]::text[], false),
    ('authenticated', 'public.collections',
      array['id','user_id','name','is_public','created_at'], array['id','user_id','name','is_public'], false),
    ('qmaps_gateway', 'public.collections',
      array[]::text[], array[]::text[], false),
    ('anon', 'public.collection_items',
      array['collection_id','business_id','created_at'], array[]::text[], false),
    ('authenticated', 'public.collection_items',
      array['collection_id','business_id','created_at'], array['collection_id','business_id'], true),
    ('qmaps_gateway', 'public.collection_items',
      array[]::text[], array[]::text[], false)
  )
  select e.role_name, e.relation into mismatch
  from expected e join pg_catalog.pg_class c on c.oid=e.relation
  where not c.relrowsecurity
    or exists (
      select from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN']) p(privilege)
      where has_table_privilege(e.role_name,e.relation,p.privilege) <> (e.deletable and p.privilege='DELETE')
    )
    or exists (
      select from pg_catalog.pg_attribute a
      where a.attrelid=e.relation and a.attnum>0 and not a.attisdropped
        and (
          has_column_privilege(e.role_name,e.relation,a.attnum,'SELECT') <> (a.attname::text=any(e.readable))
          or has_column_privilege(e.role_name,e.relation,a.attnum,'INSERT') <> (a.attname::text=any(e.insertable))
          or has_column_privilege(e.role_name,e.relation,a.attnum,'UPDATE')
          or has_column_privilege(e.role_name,e.relation,a.attnum,'REFERENCES')
        )
    )
  limit 1;

  if found then
    raise exception 'Unexpected effective collection privileges or RLS for % on %', mismatch.role_name, mismatch.relation;
  end if;
end;
$verify$;
