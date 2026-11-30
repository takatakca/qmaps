\set ON_ERROR_STOP on
set transaction isolation level read committed;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog, public, pg_temp;
set local timezone = 'UTC';

do $role$
begin
  if to_regclass('qmaps_private.accounts') is null
     or to_regclass('qmaps_ops.applied_migrations') is null
     or to_regclass('qmaps_ops.verified_restaurant_category_batches') is null
     or current_user in ('anon','authenticated','qmaps_gateway','service_role')
     or not exists (select from pg_namespace n join pg_roles r on r.rolname=current_user
                    where n.nspname='qmaps_ops' and (r.rolsuper or pg_has_role(r.oid,n.nspowner,'USAGE')))
  then raise exception 'Verified restaurant categories require the upgraded QMAPS database and its operator role';
  end if;
end;
$role$;

create temporary table verified_restaurant_options (
  action text not null check (action in ('preview','apply','withdraw')),
  batch_id text not null check (batch_id ~ '^[a-z0-9][a-z0-9-]{0,79}$'),
  input_sha text,
  check ((action='withdraw' and input_sha is null) or
         (action<>'withdraw' and input_sha ~ '^[a-f0-9]{64}$' and input_sha is not null))
) on commit drop;
insert into pg_temp.verified_restaurant_options values (:'restaurant_action',:'restaurant_batch',nullif(:'restaurant_sha',''));

create temporary table verified_restaurant_input (
  id uuid primary key,
  source_ref text not null unique check (source_ref ~ '^[1-9][0-9]{0,19}$'),
  reviewed_name_sha256 text not null check (reviewed_name_sha256 ~ '^[a-f0-9]{64}$')
) on commit drop;
create temporary table verified_restaurant_result (value jsonb not null) on commit drop;
