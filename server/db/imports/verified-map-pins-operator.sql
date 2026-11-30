-- Explicit local operator action. The wrapper supplies a single transaction
-- and the SHA-256 of the exact approved input. Coordinates are not geocoded.
\if :pin_preview
\else
do $lock$
begin
  -- Serialize with the catalogue/pilot loaders, publication and rollback.
  perform pg_advisory_xact_lock(hashtextextended('QMAPS FLEXS basic catalogue staging', 0));
end;
$lock$;

create table if not exists qmaps_ops.verified_map_pin_batches (
  batch_id text primary key,
  input_sha text not null check (input_sha ~ '^[a-f0-9]{64}$'),
  input_count integer not null check (input_count between 1 and 50000),
  applied_count integer not null check (applied_count between 1 and input_count),
  applied_at timestamptz not null default clock_timestamp(),
  withdrawal_attempted_at timestamptz,
  withdrawn_count integer,
  preserved_count integer,
  check ((withdrawal_attempted_at is null and withdrawn_count is null and preserved_count is null)
      or (withdrawal_attempted_at is not null and withdrawn_count is not null and preserved_count is not null
          and withdrawn_count >= 0 and preserved_count >= 0 and withdrawn_count + preserved_count = applied_count))
);

create table if not exists qmaps_ops.verified_map_pin_members (
  batch_id text not null references qmaps_ops.verified_map_pin_batches(batch_id),
  business_id uuid not null,
  source text not null,
  source_ref text not null,
  licence text not null,
  latitude double precision not null,
  longitude double precision not null,
  expected_fingerprint text not null check (expected_fingerprint ~ '^[a-f0-9]{64}$'),
  primary key (batch_id,business_id),
  unique (batch_id,source,source_ref)
);
create index if not exists verified_map_pin_members_business_id_idx
  on qmaps_ops.verified_map_pin_members(business_id);
revoke all on qmaps_ops.verified_map_pin_batches, qmaps_ops.verified_map_pin_members
  from public, anon, authenticated, qmaps_gateway, service_role;
\endif

create or replace function pg_temp.verified_map_pin_fingerprint(place public.businesses)
returns text language sql stable strict set search_path = pg_catalog, public as $$
  select encode(sha256(convert_to(
    (to_jsonb(place) - array['avg_rating','reviews_count','updated_at'])::text,'UTF8'
  )),'hex');
$$;

do $pins$
declare
  opts pg_temp.verified_map_pin_options%rowtype;
  prior_sha text;
  prior_input integer;
  prior_applied integer;
  prior_withdrawal timestamptz;
  prior_preserved integer;
  has_prior boolean := false;
  have_ledger boolean;
  v_input integer := 0;
  v_eligible integer := 0;
  v_applied integer := 0;
  v_skipped integer := 0;
  v_withdrawn integer := 0;
  v_preserved integer := 0;
  v_verified integer;
  outcome text;
begin
  select * into strict opts from pg_temp.verified_map_pin_options;
  have_ledger := to_regclass('qmaps_ops.verified_map_pin_batches') is not null
             and to_regclass('qmaps_ops.verified_map_pin_members') is not null;
  if have_ledger then
    select p.input_sha,p.input_count,p.applied_count,p.withdrawal_attempted_at,p.preserved_count
    into prior_sha,prior_input,prior_applied,prior_withdrawal,prior_preserved
    from qmaps_ops.verified_map_pin_batches p where p.batch_id = opts.batch_id;
    has_prior := found;
    if has_prior then
      if opts.input_sha is not null and prior_sha <> opts.input_sha then
        raise exception 'This pin batch has a different reviewed CSV SHA-256';
      end if;
      if prior_applied <> (select count(*) from qmaps_ops.verified_map_pin_members m where m.batch_id=opts.batch_id) then
        raise exception 'Verified pin batch receipt does not match its membership';
      end if;
    end if;
  end if;

  if opts.action = 'withdraw' and not has_prior then
    raise exception 'No applied receipt for this verified pin batch';
  elsif has_prior and prior_withdrawal is not null and opts.action <> 'preview' then
    outcome := 'already_withdrawn';
    v_input := prior_input;
    v_skipped := prior_input - prior_applied;
    v_preserved := prior_preserved;
  elsif has_prior and opts.action = 'apply' then
    outcome := 'already_applied';
    v_input := prior_input;
    v_skipped := prior_input - prior_applied;
  elsif opts.action = 'withdraw' then
    lock table public.businesses in share row exclusive mode;
    lock table public.business_claims, public.business_claim_requests in share mode;
    with changed as (
      update public.businesses b set latitude=null, longitude=null
      from qmaps_ops.verified_map_pin_members m
      where m.batch_id=opts.batch_id and m.business_id=b.id
        and b.is_active and b.status in ('open','temporarily_closed','seasonal') and b.country='CA'
        and not b.is_claimed and b.owner_user_id is null
        and b.latitude=m.latitude and b.longitude=m.longitude
        and b.attributes #> '{qmaps_directory_import,source}'=to_jsonb(m.source)
        and b.attributes #> '{qmaps_directory_import,external_id}'=to_jsonb(m.source_ref)
        and b.attributes #> '{qmaps_directory_import,licence}'=to_jsonb(m.licence)
        and pg_temp.verified_map_pin_fingerprint(b)=m.expected_fingerprint
        and not exists (select 1 from public.business_claims c where c.business_id=b.id and c.status in ('pending','approved'))
        and not exists (select 1 from public.business_claim_requests c where c.business_id=b.id and c.status in ('pending','approved'))
      returning (b.latitude is null and b.longitude is null) as unset
    )
    select count(*), count(*) filter (where unset) into v_withdrawn,v_verified from changed;
    if v_verified <> v_withdrawn then
      raise exception 'Pin withdrawal did not clear the expected coordinates';
    end if;
    v_input := prior_input;
    v_skipped := prior_input - prior_applied;
    v_preserved := prior_applied - v_withdrawn;
    update qmaps_ops.verified_map_pin_batches
      set withdrawal_attempted_at=clock_timestamp(), withdrawn_count=v_withdrawn, preserved_count=v_preserved
      where batch_id=opts.batch_id;
    outcome := case when v_preserved > 0 then 'preserved' else 'withdrawn' end;
  else
    select count(*) into v_input from pg_temp.verified_map_pin_input;
    if v_input not between 1 and 50000 then
      raise exception 'Verified pin CSV must contain 1 to 50000 rows';
    end if;
    -- Broad geographic bounds are only a sanity check, not a substitute for
    -- the source's exact coordinates, civic location and current QA.
    if exists (
      select 1 from pg_temp.verified_map_pin_input i
      where i.latitude::numeric not between 44.5 and 62.7 or i.longitude::numeric not between -80 and -56.8
        or (i.source='shb' and (i.latitude::numeric not between 44.5 and 46.1 or i.longitude::numeric not between -73 and -70.8))
        or (i.source='mtl_food' and (i.latitude::numeric not between 45.35 and 45.8 or i.longitude::numeric not between -74.1 and -73.35))
    ) then
      raise exception 'Verified pin CSV has coordinates outside the allowed geographic bounds';
    end if;
    if opts.action = 'apply' then
      lock table public.businesses in share row exclusive mode;
      lock table public.business_claims, public.business_claim_requests in share mode;
    end if;
    create temporary table verified_map_pin_reserved (business_id uuid primary key) on commit drop;
    if have_ledger then
      -- Another live receipt still owns those coordinates, even if somebody
      -- has manually erased them. That batch must be resolved first.
      insert into pg_temp.verified_map_pin_reserved
      select distinct m.business_id from qmaps_ops.verified_map_pin_members m
      join qmaps_ops.verified_map_pin_batches p using (batch_id)
      join pg_temp.verified_map_pin_input i on i.id::uuid=m.business_id
      where p.withdrawal_attempted_at is null;
    end if;
    analyze pg_temp.verified_map_pin_input;
    create temporary table verified_map_pin_plan on commit drop as
      with ref_counts as (
        select i.source,i.source_ref,count(*) as hits
        from pg_temp.verified_map_pin_input i
        join public.businesses d
          on d.attributes #> '{qmaps_directory_import,source}'=to_jsonb(i.source)
         and d.attributes #> '{qmaps_directory_import,external_id}'=to_jsonb(i.source_ref)
        group by i.source,i.source_ref
      )
      select b.id as business_id,i.source,i.source_ref,l.licence,
        i.latitude::double precision as latitude,i.longitude::double precision as longitude
      from pg_temp.verified_map_pin_input i
      join public.businesses b on b.id=i.id::uuid
      join ref_counts rc on rc.source=i.source and rc.source_ref=i.source_ref
      join (values ('shb','CC0-1.0'),('mtl_food','CC-BY-4.0'),('sit','CC-BY-4.0')) l(source,licence)
        on l.source=i.source
      where rc.hits=1
        and b.is_active and b.status in ('open','temporarily_closed','seasonal') and b.country='CA'
        and (i.source<>'shb' or b.city='Sherbrooke')
        and not b.is_claimed and b.owner_user_id is null
        and b.latitude is null and b.longitude is null
        and b.attributes #> '{qmaps_directory_import,source}'=to_jsonb(i.source)
        and b.attributes #> '{qmaps_directory_import,external_id}'=to_jsonb(i.source_ref)
        and b.attributes #> '{qmaps_directory_import,licence}'=to_jsonb(l.licence)
        and not exists (select 1 from pg_temp.verified_map_pin_reserved r where r.business_id=b.id)
        and not exists (select 1 from public.business_claims c where c.business_id=b.id and c.status in ('pending','approved'))
        and not exists (select 1 from public.business_claim_requests c where c.business_id=b.id and c.status in ('pending','approved'));
    select count(*) into v_eligible from pg_temp.verified_map_pin_plan;
    v_skipped := v_input - v_eligible;
    if opts.action = 'preview' then
      outcome := 'preview';
    else
      if v_eligible=0 then
        raise exception 'No eligible verified map pins; nothing applied';
      end if;
      update public.businesses b set latitude=p.latitude, longitude=p.longitude
      from pg_temp.verified_map_pin_plan p where p.business_id=b.id;
      get diagnostics v_applied = row_count;
      if v_applied<>v_eligible then
        raise exception 'Applied coordinate count does not match the verified map pin plan';
      end if;
      insert into qmaps_ops.verified_map_pin_batches (batch_id,input_sha,input_count,applied_count)
      values (opts.batch_id,opts.input_sha,v_input,v_applied);
      insert into qmaps_ops.verified_map_pin_members
        (batch_id,business_id,source,source_ref,licence,latitude,longitude,expected_fingerprint)
      select opts.batch_id,b.id,p.source,p.source_ref,p.licence,b.latitude,b.longitude,
        pg_temp.verified_map_pin_fingerprint(b)
      from pg_temp.verified_map_pin_plan p join public.businesses b on b.id=p.business_id
      where b.latitude=p.latitude and b.longitude=p.longitude;
      get diagnostics v_verified = row_count;
      if v_verified<>v_applied then
        raise exception 'Applied coordinates do not match the verified map pin receipt';
      end if;
      outcome := 'applied';
    end if;
  end if;
  insert into pg_temp.verified_map_pin_result values (jsonb_build_object(
    'action',opts.action,'batch',opts.batch_id,'status',outcome,
    'input',v_input,'eligible',v_eligible,'applied',v_applied,'skipped',v_skipped,
    'withdrawn',v_withdrawn,'preserved',v_preserved
  ));
end;
$pins$;

select value from pg_temp.verified_map_pin_result;
