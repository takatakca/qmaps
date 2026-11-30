#!/bin/sh
set -eu

query() {
  psql -X -Atq -v ON_ERROR_STOP=1 -c "$1"
}

[ "$(query 'select current_database()')" = qmaps_verified_map_pins_test ] || {
  echo 'Map pin fixtures require a disposable database named qmaps_verified_map_pins_test.' >&2
  exit 2
}

import_dir=$(CDPATH= cd -- "$(dirname -- "$0")/../db/imports" && pwd)
fixtures=$(mktemp -d)
trap 'rm -rf "$fixtures"' EXIT
trap 'exit 1' HUP INT TERM

run() {
  sh "$import_dir/run-verified-map-pins.sh" "$@" >"$fixtures/result.json" 2>"$fixtures/result.err"
}

digest() {
  sha256sum "$1" | cut -d ' ' -f1
}

report() (
  status=$1 input=$2 eligible=$3 applied=$4 skipped=$5 withdrawn=$6 preserved=$7
  shift 7
  run "$@" || { cat "$fixtures/result.err" >&2; exit 1; }
  matched=$(psql -X -Atq -v ON_ERROR_STOP=1 -v result="$(cat "$fixtures/result.json")" \
    -v action="$1" -v batch="$2" -v status="$status" -v input="$input" -v eligible="$eligible" \
    -v applied="$applied" -v skipped="$skipped" -v withdrawn="$withdrawn" -v preserved="$preserved" <<'SQL'
select 1 from (select :'result'::jsonb as report) p
where report->>'action' = :'action' and report->>'batch' = :'batch' and report->>'status' = :'status'
  and not exists (
    select from (values ('input', :'input'), ('eligible', :'eligible'), ('applied', :'applied'),
      ('skipped', :'skipped'), ('withdrawn', :'withdrawn'), ('preserved', :'preserved')) expected(key, count)
    where jsonb_typeof(report->key) is distinct from 'number'
      or (expected.count <> '*' and report->>key is distinct from expected.count)
  );
SQL
  )
  [ "$matched" = 1 ] || { cat "$fixtures/result.json" >&2; exit 1; }
)

business_state() {
  query "select md5(coalesce(string_agg((${1:-to_jsonb(b)})::text, E'\n' order by id), ''))
    from public.businesses b ${2:-};
    select md5(coalesce(string_agg(to_jsonb(c)::text, E'\n' order by id), '')) from public.business_claims c;
    select md5(coalesce(string_agg(to_jsonb(c)::text, E'\n' order by id), '')) from public.business_claim_requests c;
    select md5(coalesce(string_agg(to_jsonb(c)::text, E'\n' order by business_id,category_id), ''))
      from public.business_categories c;"
}

receipt_state() {
  if [ -n "$(query "select to_regclass('qmaps_ops.verified_map_pin_batches')")" ]; then
    query "select md5(coalesce(string_agg(to_jsonb(b)::text, E'\n' order by batch_id), ''))
        from qmaps_ops.verified_map_pin_batches b;
      select md5(coalesce(string_agg(to_jsonb(m)::text, E'\n' order by to_jsonb(m)::text), ''))
        from qmaps_ops.verified_map_pin_members m;"
  fi
}

reject() (
  before=$(business_state)
  ledger=$(receipt_state)
  if run "$@"; then
    echo "Rejected map pin $1 unexpectedly succeeded." >&2
    cat "$fixtures/result.json" >&2
    exit 1
  fi
  [ ! -s "$fixtures/result.json" ]
  [ -s "$fixtures/result.err" ]
  [ "$(business_state)" = "$before" ]
  [ "$(receipt_state)" = "$ledger" ]
)

prefix=fa000060-1234-5000-8000-
batch=pins-2099-02-01-fixture
sherbrooke=pins-2099-02-01-sherbrooke
pin_id() { printf '%s%012d' "$prefix" "$1"; }
shb_ref() { printf 'ae000060-1234-5000-8000-%012d' "$1"; }

[ "$(query "select count(*) from public.businesses where id::text like '$prefix%'")" = 0 ]
psql -X -Atq -v ON_ERROR_STOP=1 <<'SQL'
insert into auth.users (id,raw_user_meta_data)
values ('fa000060-1234-5000-8000-000000000099','{"display_name":"QA sans identité réelle"}');

insert into public.businesses (id,name,address,city,country,latitude,longitude,is_active,is_claimed,owner_user_id,status,attributes)
select ('fa000060-1234-5000-8000-' || lpad(n::text,12,'0'))::uuid,
  'Fiche synthétique de recette ' || n, 'Civique de recette ' || n,
  case when n in (1,4,20) then 'Sherbrooke' when n=3 then 'Québec' else 'Montréal' end,
  case when n=18 then 'US' else 'CA' end,
  case when n in (10,11) then 45.455 end, case when n=11 then -73.552 end,
  n <> 12, n=16, case when n=17 then 'fa000060-1234-5000-8000-000000000099'::uuid end,
  case n when 4 then 'temporarily_closed' when 5 then 'seasonal' when 13 then 'hidden' else 'open' end,
  case when n=7 then '{}'::jsonb else jsonb_build_object('qmaps_directory_import',jsonb_build_object(
    'source',case when n in (1,4,20,23) then 'shb' when n=3 then 'sit' else 'mtl_food' end,
    'external_id',case when n in (1,4,20,23) then 'ae000060-1234-5000-8000-' || lpad(n::text,12,'0')
                       when n=3 then 'sit-fixture-3' when n=88 then '917008' else (917000+n)::text end,
    'licence',case when n in (1,4,9,20,23) then 'CC0-1.0' else 'CC-BY-4.0' end,
    'cohort','source-verified-synthetic')) end
from unnest(array[1,2,3,4,5,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,88]) n;

insert into public.business_claims (business_id,user_id,status) values
  ('fa000060-1234-5000-8000-000000000014','fa000060-1234-5000-8000-000000000099','pending'),
  ('fa000060-1234-5000-8000-000000000021','fa000060-1234-5000-8000-000000000099','approved');
insert into public.business_claim_requests (business_id,user_id,status,contact_name,business_email) values
  ('fa000060-1234-5000-8000-000000000015','fa000060-1234-5000-8000-000000000099','approved','QA','fixture@example.invalid'),
  ('fa000060-1234-5000-8000-000000000022','fa000060-1234-5000-8000-000000000099','pending','QA','fixture@example.invalid');
SQL

header='id,source,source_ref,latitude,longitude'
{
  printf '%s\n' "$header"
  for row in $(seq 1 19) 21 22 23; do
    case "$row" in
      1|4|23) printf '%s,shb,%s,45.404,-71.893\n' "$(pin_id "$row")" "$(shb_ref "$row")" ;;
      3) printf '%s,sit,sit-fixture-3,46.812,-71.208\n' "$(pin_id "$row")" ;;
      19) printf '%s,mtl_food,929999,45.509,-73.555\n' "$(pin_id "$row")" ;;
      *) printf '%s,mtl_food,%s,45.509,-73.555\n' "$(pin_id "$row")" "$((917000+row))" ;;
    esac
  done
} >"$fixtures/approved.csv"
sha=$(digest "$fixtures/approved.csv")

sed '1s/longitude/lng/' "$fixtures/approved.csv" >"$fixtures/wrong-header.csv"
sed '2s/,shb,/,osm,/' "$fixtures/approved.csv" >"$fixtures/odbl.csv"
sed '2s/,45.404,/,NaN,/' "$fixtures/approved.csv" >"$fixtures/not-finite.csv"
sed '2s/,45.404,/,90,/' "$fixtures/approved.csv" >"$fixtures/outside-quebec.csv"
sed "2s/$(shb_ref 1)/123/" "$fixtures/approved.csv" >"$fixtures/invalid-shb.csv"
sed '3s/,917002,/,0917002,/' "$fixtures/approved.csv" >"$fixtures/invalid-mtl.csv"
sed '2s/,45.404,/,45.405,/' "$fixtures/approved.csv" >"$fixtures/changed.csv"
{ cat "$fixtures/approved.csv"; tail -n 1 "$fixtures/approved.csv"; } >"$fixtures/duplicate.csv"
reject apply "$batch" "$fixtures/approved.csv" "$(digest "$fixtures/changed.csv")"
for invalid in wrong-header odbl not-finite outside-quebec invalid-shb invalid-mtl duplicate; do
  reject apply "$batch" "$fixtures/$invalid.csv" "$(digest "$fixtures/$invalid.csv")"
done
reject withdraw "$batch"

snapshot=$(business_state)
previews=$(receipt_state)
{ head -n 1 "$fixtures/approved.csv"; tail -n 1 "$fixtures/approved.csv"; } >"$fixtures/no-eligible.csv"
no_eligible_sha=$(digest "$fixtures/no-eligible.csv")
report preview 1 0 0 1 0 0 preview "$batch" "$fixtures/no-eligible.csv" "$no_eligible_sha"
reject apply "$batch" "$fixtures/no-eligible.csv" "$no_eligible_sha"
report preview 22 5 0 17 0 0 preview "$batch" "$fixtures/approved.csv" "$sha"
[ "$(business_state)" = "$snapshot" ]
[ "$(receipt_state)" = "$previews" ]

first_five="'$(pin_id 1)','$(pin_id 2)','$(pin_id 3)','$(pin_id 4)','$(pin_id 5)'"
unrelated="where id not in ($first_five)"
before_unrelated=$(business_state '' "$unrelated")
fields_without_location="to_jsonb(b) - array['latitude','longitude','location','updated_at']"
before_identity=$(business_state "$fields_without_location")
report applied 22 5 5 17 0 0 apply "$batch" "$fixtures/approved.csv" "$sha"
[ "$(business_state '' "$unrelated")" = "$before_unrelated" ]
[ "$(business_state "$fields_without_location")" = "$before_identity" ]

[ "$(query "select count(*) from public.businesses b where b.id in ($first_five)
  and (latitude,longitude) = (case when b.id in ('$(pin_id 1)','$(pin_id 4)') then 45.404
    when b.id='$(pin_id 3)' then 46.812 else 45.509 end, case when b.id in ('$(pin_id 1)','$(pin_id 4)') then -71.893
    when b.id='$(pin_id 3)' then -71.208 else -73.555 end)
  and ST_X(b.location::geometry)=longitude and ST_Y(b.location::geometry)=latitude")" = 5 ]
[ "$(query "select count(*) from qmaps_ops.verified_map_pin_batches where batch_id='$batch'
  and input_sha='$sha' and input_count=22 and applied_count=5")" = 1 ]
[ "$(query "select count(*) from qmaps_ops.verified_map_pin_members where batch_id='$batch'")" = 5 ]
[ "$(query "select count(*) from unnest(array['anon','authenticated','qmaps_gateway','service_role']) role_name
  cross join unnest(array['qmaps_ops.verified_map_pin_batches','qmaps_ops.verified_map_pin_members']) object_name
  where has_table_privilege(role_name,object_name,'SELECT,INSERT,UPDATE,DELETE')")" = 0 ]

applied_state=$(business_state)
applied_receipt=$(receipt_state)
report already_applied 22 0 0 17 0 0 apply "$batch" "$fixtures/approved.csv" "$sha"
[ "$(business_state)" = "$applied_state" ]
[ "$(receipt_state)" = "$applied_receipt" ]
reject apply "$batch" "$fixtures/changed.csv" "$(digest "$fixtures/changed.csv")"

# Clearing the coordinates out of band must not let a second batch steal an
# active receipt. Restore the pair before checking withdrawal protection.
reserved=pins-2099-02-01-reserved
printf '%s\n%s,shb,%s,45.404,-71.893\n' "$header" "$(pin_id 4)" "$(shb_ref 4)" >"$fixtures/reserved.csv"
reserved_sha=$(digest "$fixtures/reserved.csv")
query "update public.businesses set latitude=null,longitude=null where id='$(pin_id 4)'" >/dev/null
report preview 1 0 0 1 0 0 preview "$reserved" "$fixtures/reserved.csv" "$reserved_sha"
reject apply "$reserved" "$fixtures/reserved.csv" "$reserved_sha"
query "update public.businesses set latitude=45.404,longitude=-71.893 where id='$(pin_id 4)'" >/dev/null

# Normal ratings do not prevent cleanup. Ownership, other content edits, a
# merchant's coordinate correction, and a claim lodged after applying do.
query "update public.businesses set reviews_count=2,avg_rating=4.75 where id='$(pin_id 1)';
  update public.businesses set description='Revised by fixture' where id='$(pin_id 2)';
  update public.businesses set is_claimed=true where id='$(pin_id 3)';
  update public.businesses set longitude=-71.895 where id='$(pin_id 4)';
  insert into public.business_claim_requests (business_id,user_id,status,contact_name,business_email)
  values ('$(pin_id 5)','${prefix}000000000099','pending','QA','fixture@example.invalid');" >/dev/null
preservation=$(business_state '' "where id <> '$(pin_id 1)'")
report preserved 22 0 0 17 1 4 withdraw "$batch"
[ "$(business_state '' "where id <> '$(pin_id 1)'")" = "$preservation" ]
[ "$(query "select count(*) from public.businesses where id='$(pin_id 1)' and latitude is null
  and longitude is null and location is null and reviews_count=2 and avg_rating=4.75")" = 1 ]

terminal=$(business_state)
terminal_receipt=$(receipt_state)
report already_withdrawn 22 0 0 17 0 4 withdraw "$batch"
report already_withdrawn 22 0 0 17 0 4 apply "$batch" "$fixtures/approved.csv" "$sha"
[ "$(business_state)" = "$terminal" ]
[ "$(receipt_state)" = "$terminal_receipt" ]

printf '\357\273\277%s\r\n%s,shb,%s,45.414,-71.888\r\n' 'flexs_id,source,source_ref,lat,lng' "$(pin_id 20)" "$(shb_ref 20)" \
  >"$fixtures/sherbrooke.csv"
shb_sha=$(digest "$fixtures/sherbrooke.csv")
report preview 1 1 0 0 0 0 preview "$sherbrooke" "$fixtures/sherbrooke.csv" "$shb_sha"
report applied 1 1 1 0 0 0 apply "$sherbrooke" "$fixtures/sherbrooke.csv" "$shb_sha"
report withdrawn 1 0 0 0 1 0 withdraw "$sherbrooke"
[ "$(query "select count(*) from public.businesses where id='$(pin_id 20)' and latitude is null and longitude is null")" = 1 ]

echo 'Verified map pin fixtures passed: safe preview, exact identity, private receipts, partial rollback and no reapply'
