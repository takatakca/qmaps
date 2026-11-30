-- Only temporary tables: preview never writes application rows or receipts.
\set ON_ERROR_STOP on
set transaction isolation level read committed;
set local lock_timeout = '5s';
set local search_path = pg_catalog, public, pg_temp;
set local timezone = 'UTC';
set local datestyle = 'ISO, YMD';
set local extra_float_digits = 3;

do $guard$
begin
  if to_regclass('qmaps_private.accounts') is null or to_regclass('qmaps_ops.applied_migrations') is null then
    raise exception 'Run only against initialized QMAPS PostgreSQL';
  end if;
  if current_user in ('anon','authenticated','qmaps_gateway','service_role')
     or not exists (
       select 1 from pg_namespace n join pg_roles r on r.rolname = current_user
       where n.nspname = 'qmaps_ops' and (r.rolsuper or pg_has_role(r.oid,n.nspowner,'USAGE'))
     ) then
    raise exception 'Run verified pins only as a QMAPS PostgreSQL operator';
  end if;
end;
$guard$;

create temporary table verified_map_pin_options (
  action text not null check (action in ('preview','apply','withdraw')),
  batch_id text not null check (batch_id ~ '^[a-z0-9][a-z0-9-]{0,79}$'),
  input_sha text,
  preview boolean not null,
  check (preview = (action = 'preview')),
  check ((action = 'withdraw' and input_sha is null)
      or (action in ('preview','apply') and input_sha is not null and input_sha ~ '^[a-f0-9]{64}$'))
) on commit drop;
insert into pg_temp.verified_map_pin_options
values (:'pin_action', :'pin_batch', nullif(:'pin_sha',''), :'pin_preview'::boolean);

create temporary table verified_map_pin_input (
  id text primary key check (id ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'),
  source text not null,
  source_ref text not null,
  latitude text not null check (latitude ~ '^[+-]?[0-9]{1,3}([.][0-9]{1,20})?$'),
  longitude text not null check (longitude ~ '^[+-]?[0-9]{1,3}([.][0-9]{1,20})?$'),
  unique (source,source_ref),
  check ((source = 'shb' and source_ref ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$')
      or (source = 'mtl_food' and source_ref ~ '^[1-9][0-9]{0,19}$')
      or (source = 'sit' and source_ref ~ '^[A-Za-z0-9][A-Za-z0-9_./:-]{0,239}$'))
) on commit drop;
create temporary table verified_map_pin_result (value jsonb not null) on commit drop;
