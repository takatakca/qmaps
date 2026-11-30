-- Explicit operator invocation only, separate from the loader and upgrades.
-- The shell wrapper supplies one transaction and passes a reviewed snapshot
-- timestamp on publication. Withdrawal depends on the batch, not staging.
\set ON_ERROR_STOP on
set transaction isolation level read committed;
set local lock_timeout = '5s';
set local search_path = pg_catalog, public, pg_temp;
set local timezone = 'UTC';
set local datestyle = 'ISO, YMD';
set local extra_float_digits = 3;

do $guard$
begin
  if to_regclass('qmaps_private.accounts') is null
     or to_regclass('qmaps_ops.applied_migrations') is null then
    raise exception 'Run only against initialized QMAPS PostgreSQL';
  end if;
  if current_user in ('anon','authenticated','qmaps_gateway','service_role')
     or not exists (
       select 1 from pg_namespace n join pg_roles r on r.rolname = current_user
       where n.nspname = 'qmaps_ops' and (r.rolsuper or pg_has_role(r.oid,n.nspowner,'USAGE'))
     ) then
    raise exception 'Run FLEXS publication only as a QMAPS PostgreSQL operator';
  end if;
  -- Same lock as the staging loader and special Montréal pilot.
  perform pg_advisory_xact_lock(hashtextextended('QMAPS FLEXS basic catalogue staging', 0));
end;
$guard$;

create temporary table flexs_basic_options (
  action text not null check (action in ('publish','withdraw')),
  source_family text not null check (source_family in ('open','odbl')),
  batch_id text not null check (batch_id ~ '^[a-z0-9][a-z0-9-]{0,79}$'),
  expected_snapshot timestamptz,
  check ((action = 'publish' and expected_snapshot is not null and isfinite(expected_snapshot))
       or (action = 'withdraw' and expected_snapshot is null))
) on commit drop;
insert into pg_temp.flexs_basic_options
values (:'flexs_action', :'flexs_family', :'flexs_batch', nullif(:'flexs_snapshot', '')::timestamptz);
create temporary table flexs_basic_result (value jsonb not null) on commit drop;

create table if not exists qmaps_ops.flexs_basic_batches (
  batch_id text primary key,
  source_family text not null check (source_family in ('open','odbl')),
  staged_at timestamptz not null,
  source_counts jsonb not null check (jsonb_typeof(source_counts) = 'object'),
  published_at timestamptz not null default clock_timestamp(),
  inserted_count bigint not null check (inserted_count >= 0),
  covered_count bigint not null check (covered_count >= 0),
  withdrawal_attempted_at timestamptz,
  withdrawn_count bigint,
  preserved_count bigint,
  check ((withdrawal_attempted_at is null and withdrawn_count is null and preserved_count is null)
      or (withdrawal_attempted_at is not null and withdrawn_count is not null and preserved_count is not null
          and withdrawn_count >= 0 and preserved_count >= 0 and withdrawn_count + preserved_count = inserted_count))
);

-- Keep the private membership even if a listing is later removed elsewhere.
-- Only records newly inserted by this batch belong to its withdrawal.
create table if not exists qmaps_ops.flexs_basic_members (
  batch_id text not null references qmaps_ops.flexs_basic_batches(batch_id),
  business_id uuid not null unique,
  source text not null,
  source_ref text not null,
  expected_fingerprint text not null check (expected_fingerprint ~ '^[0-9a-f]{64}$'),
  primary key (batch_id, business_id),
  unique (source, source_ref)
);

revoke all on qmaps_ops.flexs_basic_batches, qmaps_ops.flexs_basic_members
  from public, anon, authenticated, qmaps_gateway, service_role;

create or replace function pg_temp.flexs_basic_fingerprint(place public.businesses)
returns text language sql stable strict set search_path = pg_catalog, public as $$
  select encode(sha256(convert_to(jsonb_build_object(
    -- Reviews update these derived fields. They are preserved, not edits
    -- to the listing's content that prevent a targeted withdrawal.
    'listing', to_jsonb(place) - array['avg_rating','reviews_count','updated_at'],
    'categories', coalesce((
      select jsonb_agg(bc.category_id order by bc.category_id)
      from public.business_categories bc where bc.business_id = (place).id
    ), '[]'::jsonb)
  )::text, 'UTF8')), 'hex');
$$;

do $apply$
declare
  opts pg_temp.flexs_basic_options%rowtype;
  receipt qmaps_ops.flexs_basic_batches%rowtype;
  expected_counts jsonb;
  actual_counts jsonb;
  expected_total bigint;
  v_inserted bigint := 0;
  v_category_links bigint := 0;
  v_covered bigint := 0;
  v_withdrawn bigint := 0;
  v_preserved bigint := 0;
  v_protected bigint;
  v_conflicting bigint;
  membership_count bigint;
  outcome text;
begin
  select * into strict opts from pg_temp.flexs_basic_options;
  select * into receipt from qmaps_ops.flexs_basic_batches where batch_id = opts.batch_id;
  if found then
    if receipt.source_family <> opts.source_family or
       (opts.action = 'publish' and receipt.staged_at <> opts.expected_snapshot) then
      raise exception 'FLEXS batch has a different source family or snapshot receipt';
    end if;
    if receipt.inserted_count <> (select count(*) from qmaps_ops.flexs_basic_members m where m.batch_id = opts.batch_id) then
      raise exception 'FLEXS publication receipt does not match its membership';
    end if;
    expected_counts := receipt.source_counts;
    v_covered := receipt.covered_count;
    if receipt.withdrawal_attempted_at is not null then
      outcome := 'already_withdrawn';
      v_preserved := receipt.preserved_count;
    elsif opts.action = 'publish' then
      outcome := 'already_published';
    else
      lock table public.businesses, public.business_categories in share row exclusive mode;
      lock table public.business_claims, public.business_claim_requests in share mode;
      update public.businesses b set is_active = false
      from qmaps_ops.flexs_basic_members m
      where m.batch_id = opts.batch_id and m.business_id = b.id
        and b.is_active and not b.is_claimed and b.owner_user_id is null
        and b.attributes #>> '{qmaps_directory_import,source}' = m.source
        and b.attributes #>> '{qmaps_directory_import,external_id}' = m.source_ref
        and b.attributes #>> '{qmaps_directory_import,cohort}' = opts.batch_id
        and pg_temp.flexs_basic_fingerprint(b) = m.expected_fingerprint
        and not exists (select 1 from public.business_claims c where c.business_id=b.id and c.status in ('pending','approved'))
        and not exists (select 1 from public.business_claim_requests c where c.business_id=b.id and c.status in ('pending','approved'));
      get diagnostics v_withdrawn = row_count;
      v_preserved := receipt.inserted_count - v_withdrawn;
      update qmaps_ops.flexs_basic_batches
      set withdrawal_attempted_at=clock_timestamp(), withdrawn_count=v_withdrawn, preserved_count=v_preserved
      where batch_id=opts.batch_id;
      outcome := case when v_preserved > 0 then 'preserved' else 'withdrawn' end;
    end if;
  elsif opts.action = 'withdraw' then
    raise exception 'No published receipt for this FLEXS batch';
  else
    if to_regclass('qmaps_ops.flexs_directory_stage') is null
       or to_regclass('qmaps_ops.flexs_directory_snapshots') is null then
      raise exception 'No complete FLEXS snapshot is staged';
    end if;
    lock table qmaps_ops.flexs_directory_stage in share mode;
    select source_counts into expected_counts from qmaps_ops.flexs_directory_snapshots
    where source_family=opts.source_family and staged_at=opts.expected_snapshot for share;
    if not found then
      raise exception 'The reviewed FLEXS snapshot is not the latest receipt for this family';
    end if;
    create temporary table flexs_basic_input on commit drop as
      select s.* from qmaps_ops.flexs_directory_stage s
      where s.staged_at=opts.expected_snapshot and
        ((opts.source_family='open' and s.licence in ('CC-BY-4.0','CC0-1.0'))
          or (opts.source_family='odbl' and s.licence='ODbL-1.0'));
    select jsonb_object_agg(counts.source, counts.quantity), sum(counts.quantity)
      into actual_counts, expected_total
    from (select source, count(*) as quantity from pg_temp.flexs_basic_input group by source) counts;
    if actual_counts is distinct from expected_counts or coalesce(expected_total,0) = 0 then
      raise exception 'Staged FLEXS rows do not match the reviewed family receipt';
    end if;
    -- The normalized name/city groups are not identity keys. Do not merge
    -- branches or attach a FLEXS identity to an existing QMAPS/ON2GO row.
    lock table public.businesses, public.business_categories in share row exclusive mode;
    create temporary table flexs_basic_pilot_members (
      business_id uuid primary key, municipal_ref text not null unique
    ) on commit drop;
    if opts.source_family='open' and to_regclass('qmaps_ops.flexs_montreal_pilot_members') is not null then
      insert into pg_temp.flexs_basic_pilot_members
      select business_id, municipal_ref from qmaps_ops.flexs_montreal_pilot_members;
    end if;
    analyze pg_temp.flexs_basic_input;
    create temporary table flexs_basic_plan on commit drop as
    with source_matches as (
      select i.source, i.source_ref, array_agg(b.id) as matching_ids
      from pg_temp.flexs_basic_input i join public.businesses b on
        b.attributes #>> '{qmaps_directory_import,source}' = i.source
        and b.attributes #>> '{qmaps_directory_import,external_id}' = i.source_ref
      group by i.source, i.source_ref
    )
    select i.*,
      case
        when sm.matching_ids is not null and sm.matching_ids <> array[i.flexs_id] then 'conflict'
        when b.id is not null and (
          (b.attributes #>> '{qmaps_directory_import,source}') is distinct from i.source
          or (b.attributes #>> '{qmaps_directory_import,external_id}') is distinct from i.source_ref
          or (b.attributes #>> '{qmaps_directory_import,licence}') is distinct from i.licence
        ) then 'conflict'
        when b.id is not null and b.is_active and b.status in ('open','temporarily_closed','seasonal') then 'covered'
        when b.id is not null or by_id.business_id is not null or by_ref.business_id is not null
          or pilot_id.business_id is not null or pilot_ref.business_id is not null then 'protected'
        else 'insert'
      end as decision
    from pg_temp.flexs_basic_input i
    left join public.businesses b on b.id=i.flexs_id
    left join source_matches sm using (source,source_ref)
    left join qmaps_ops.flexs_basic_members by_id on by_id.business_id=i.flexs_id
    left join qmaps_ops.flexs_basic_members by_ref on by_ref.source=i.source and by_ref.source_ref=i.source_ref
    left join pg_temp.flexs_basic_pilot_members pilot_id on pilot_id.business_id=i.flexs_id
    left join pg_temp.flexs_basic_pilot_members pilot_ref on i.source='mtl_food' and pilot_ref.municipal_ref=i.source_ref;
    select count(*) filter (where decision='covered'), count(*) filter (where decision='protected'),
      count(*) filter (where decision='conflict')
    into v_covered, v_protected, v_conflicting from pg_temp.flexs_basic_plan;
    if v_protected <> 0 or v_conflicting <> 0 then
      raise exception 'FLEXS family has % protected inactive/historic rows and % identity conflicts; nothing published',
        v_protected, v_conflicting;
    end if;
    insert into public.businesses (
      id,name,description,address,city,region,country,latitude,longitude,
      owner_user_id,is_claimed,is_active,status,is_open,hours,hours_json,special_hours,attributes
    )
    select i.flexs_id,i.name,nullif(concat_ws(' · ',
      case when i.trade is not null then 'Activité : ' || i.trade end,
      case when i.other_name is not null then 'Autre nom : ' || i.other_name end
    ),''),'',i.city,i.region,'CA',null,null,null,false,true,'open',false,null,null,null,
      jsonb_build_object('qmaps_directory_import',jsonb_build_object(
        'source',i.source,'external_id',i.source_ref,'licence',i.licence,'cohort',opts.batch_id))
    from pg_temp.flexs_basic_plan i where i.decision='insert';
    get diagnostics v_inserted = row_count;
    if v_inserted + v_covered <> expected_total then
      raise exception 'FLEXS inserted and covered counts do not match the reviewed snapshot';
    end if;
    -- Preserve only the two explicit RBQ categories that have exact QMAPS
    -- counterparts. Unclassified records remain searchable by name and city.
    insert into public.business_categories (business_id, category_id)
    select i.flexs_id, c.id from pg_temp.flexs_basic_plan i
    join (values ('electrical-work','electricians'), ('plumbing','plumbers')) mapping(flexs_slug,qmaps_slug)
      on i.category_slug=mapping.flexs_slug
    join public.categories c on c.slug=mapping.qmaps_slug and c.is_active
    where i.decision='insert' and i.source='rbq';
    get diagnostics v_category_links = row_count;
    insert into qmaps_ops.flexs_basic_batches (batch_id,source_family,staged_at,source_counts,inserted_count,covered_count)
    values (opts.batch_id,opts.source_family,opts.expected_snapshot,expected_counts,v_inserted,v_covered);
    insert into qmaps_ops.flexs_basic_members (batch_id,business_id,source,source_ref,expected_fingerprint)
    select opts.batch_id,b.id,i.source,i.source_ref,pg_temp.flexs_basic_fingerprint(b)
    from pg_temp.flexs_basic_plan i join public.businesses b on b.id=i.flexs_id where i.decision='insert';
    get diagnostics membership_count = row_count;
    if membership_count <> v_inserted then
      raise exception 'FLEXS inserted rows do not match the new withdrawal membership';
    end if;
    outcome := 'published';
  end if;

  insert into pg_temp.flexs_basic_result values (jsonb_build_object(
    'action',opts.action,'batch',opts.batch_id,'source_family',opts.source_family,
    'snapshot_at',coalesce(receipt.staged_at,opts.expected_snapshot),'source_counts',expected_counts,
    'status',outcome,'published',v_inserted,'covered',v_covered,'category_links',v_category_links,
    'withdrawn',v_withdrawn,'preserved',v_preserved
  ));
end;
$apply$;

select value from pg_temp.flexs_basic_result;
