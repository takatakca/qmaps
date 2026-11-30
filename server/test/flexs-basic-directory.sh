#!/bin/sh
set -eu

query() { psql -X -Atq -v ON_ERROR_STOP=1 -c "$1"; }
[ "$(query 'select current_database()')" = qmaps_flexs_stage_test ] || {
  echo 'The FLEXS bulk test requires an isolated qmaps_flexs_stage_test database.' >&2
  exit 2
}

import_dir=$(CDPATH= cd -- "$(dirname -- "$0")/../db/imports" && pwd)
fixtures=$(mktemp -d)
trap 'rm -rf "$fixtures"' EXIT HUP INT TERM

operator() {
  sh "$import_dir/run-flexs-basic-directory.sh" "$@" >"$fixtures/result" 2>"$fixtures/error"
}
export_identities() {
  psql -X -Atq -v ON_ERROR_STOP=1 -f "$import_dir/export-flexs-public-identities.sql" >"$fixtures/export.csv"
  [ "$(head -n 1 "$fixtures/export.csv")" = 'id,source,source_ref' ]
}
refused() {
  error=$1; shift
  if operator "$@"; then echo 'Rejected FLEXS bulk operation unexpectedly passed' >&2; exit 1; fi
  grep -F "$error" "$fixtures/error" >/dev/null || { cat "$fixtures/error" >&2; exit 1; }
}
report() (
  lifecycle=$1 inserted=$2 covered=$3 withdrawn=$4 preserved=$5
  shift 5
  operator "$@" || { cat "$fixtures/error" >&2; exit 1; }
  matched=$(psql -X -Atq -v ON_ERROR_STOP=1 -v result="$(cat "$fixtures/result")" \
    -v lifecycle="$lifecycle" -v inserted="$inserted" -v covered="$covered" \
    -v withdrawn="$withdrawn" -v preserved="$preserved" <<'SQL'
select 1 from (select :'result'::jsonb as r) x
where r->>'status'=:'lifecycle' and r->'published'=:'inserted'::jsonb and r->'covered'=:'covered'::jsonb
  and r->'withdrawn'=:'withdrawn'::jsonb and r->'preserved'=:'preserved'::jsonb;
SQL
)
  [ "$matched" = 1 ] || { cat "$fixtures/result" >&2; exit 1; }
)

prefix=fa000061-0000-5000-8000-
first=${prefix}000000000001
second=${prefix}000000000002
pilot=${prefix}000000000003
shop=${prefix}000000000004
osm=${prefix}000000000008
own=${prefix}000000000009
actor=${prefix}000000000010
open_batch=flexs-fixture-open
odbl_batch=flexs-fixture-odbl

header='id,source,source_ref,name,other_name,city,region,province,trade,category_slug,status'
{
  printf '%s\n' "$header"
  printf '%s\n' "$first,rbq,bulk001,Commerce même nom,Alias réel,Québec,,QC,Plumbing,plumbing,listed"
  printf '%s\n' "$second,rbq,bulk002,Commerce même nom,,Québec,,QC,Electrical,electrical-work,listed"
  printf '%s\n' "$pilot,mtl_food,910061,Restaurant pilote,,Montréal,,QC,Restaurant,,listed"
  printf '%s\n' "$shop,mtl_shops,bulk004,Commerce de rue,,Montréal,,QC,Commerce,,listed"
  printf '%s\n' "${prefix}000000000005,opc,bulk005,Commerce OPC,,Laval,,QC,Travel Agency,,listed"
  printf '%s\n' "${prefix}000000000006,sit,bulk006,Commerce SIT,,Québec,,QC,Hotel,,listed"
  printf '%s\n' "${prefix}000000000007,shb,bulk007,Commerce SHB,,Sherbrooke,,QC,Commerce,,listed"
} >"$fixtures/open.csv"
printf '%s\n%s\n' "$header" "$osm,osm,bulk008,Commerce OSM,,Laval,,QC,Restaurant,,listed" >"$fixtures/odbl.csv"

before=$(query 'select count(*) from public.businesses')
sh "$import_dir/stage-flexs-directory.sh" open "$fixtures/open.csv" >/dev/null
sh "$import_dir/stage-flexs-directory.sh" odbl "$fixtures/odbl.csv" >/dev/null
[ "$(query 'select count(*) from public.businesses')" = "$before" ]
open_marker=$(query "select staged_at from qmaps_ops.flexs_directory_snapshots where source_family='open'")
odbl_marker=$(query "select staged_at from qmaps_ops.flexs_directory_snapshots where source_family='odbl'")
refused 'not the latest receipt' publish open "$open_batch" "$odbl_marker"
refused 'No published receipt' withdraw open "$open_batch"

query "insert into public.businesses(id,name,city,address,latitude,longitude,attributes) values
  ('$pilot','Restaurant pilote enrichi','Montréal','Adresse vérifiée de recette',45.5,-73.5,
    '{\"qmaps_directory_import\":{\"source\":\"mtl_food\",\"external_id\":\"910061\",\"licence\":\"CC-BY-4.0\",\"cohort\":\"mtl-pilot\"}}'),
  ('$own','Commerce même nom','Québec','Adresse QMAPS de recette',null,null,
    '{\"qmaps_directory_import\":{\"source\":\"on2go.ca\",\"external_id\":\"existing\"}}'),
  ('$first','UUID collision','Québec','Adresse existante',null,null,'{}')" >/dev/null
refused '1 identity conflicts' publish open "$open_batch" "$open_marker"
[ "$(query "select count(*) from public.businesses where id::text like '$prefix%'")" = 3 ]
query "delete from public.businesses where id='$first';
  update public.businesses set attributes='{\"qmaps_directory_import\":{\"source\":\"rbq\",\"external_id\":\"bulk001\",\"licence\":\"CC-BY-4.0\"}}'
  where id='$own'" >/dev/null
refused '1 identity conflicts' publish open "$open_batch" "$open_marker"
query "update public.businesses set attributes='{\"qmaps_directory_import\":{\"source\":\"on2go.ca\",\"external_id\":\"existing\"}}' where id='$own'" >/dev/null
unrelated=$(query "select to_jsonb(b) from public.businesses b where id in ('$pilot','$own') order by id")

report published 6 1 0 0 publish open "$open_batch" "$open_marker"
[ "$(query "select count(*) from public.businesses where id='$osm'")" = 0 ]
[ "$(query "select count(*) from public.businesses b where id::text like '$prefix%'
  and b.attributes #>> '{qmaps_directory_import,cohort}' = '$open_batch'
  and is_active and status='open' and not is_open and not is_claimed and owner_user_id is null
  and address='' and latitude is null and longitude is null and hours is null and hours_json is null
  and special_hours is null and phone is null and website is null and postal_code is null")" = 6 ]
[ "$(query "select count(*) from public.businesses where id in ('$first','$second') and name='Commerce même nom'")" = 2 ]
[ "$(query "select count(*) from public.businesses where id='$first' and description like '%Plumbing%Alias réel%'")" = 1 ]
[ "$(query "select string_agg(c.slug, ',' order by bc.business_id) from public.business_categories bc
  join public.categories c on c.id=bc.category_id where bc.business_id::text like '$prefix%'")" = 'plumbers,electricians' ]
[ "$(query "select count(*) from unnest(array['anon','authenticated','qmaps_gateway','service_role']) r
  cross join unnest(array['qmaps_ops.flexs_basic_batches','qmaps_ops.flexs_basic_members']) t
  where has_table_privilege(r,t,'SELECT,INSERT,UPDATE,DELETE')")" = 0 ]
report already_published 0 1 0 0 publish open "$open_batch" "$open_marker"
report published 1 0 0 0 publish odbl "$odbl_batch" "$odbl_marker"
[ "$(query "select count(*) from public.businesses
  where id='$osm' and attributes #>> '{qmaps_directory_import,licence}' = 'ODbL-1.0'")" = 1 ]
export_identities
[ "$(grep -c "^$prefix" "$fixtures/export.csv")" = 8 ]
grep -Fx "$pilot,mtl_food,910061" "$fixtures/export.csv" >/dev/null
grep -Fx "$osm,osm,bulk008" "$fixtures/export.csv" >/dev/null
if grep -q "^$own," "$fixtures/export.csv"; then echo 'Unexpected ON2GO row in FLEXS export' >&2; exit 1; fi

query "insert into auth.users(id) values ('$actor');
  insert into public.reviews(business_id,user_id,rating,body) values ('$first','$actor',4,'Avis de recette');
  insert into public.bookmarks(business_id,user_id) values ('$first','$actor');
  insert into qmaps_private.media(id,business_id,user_id,mime,data) values
    ('$actor','$first','$actor','image/png',decode('00','hex'));
  update public.business_categories set category_id=(select id from public.categories where slug='plumbers')
    where business_id='$second';
  update public.businesses set is_claimed=true where id='$shop'" >/dev/null
query "delete from qmaps_ops.flexs_directory_snapshots where source_family='open'" >/dev/null
report preserved 0 1 4 2 withdraw open "$open_batch"
[ "$(query "select count(*) from public.businesses where id in ('$second','$shop','$osm') and is_active")" = 3 ]
[ "$(query "select c.slug from public.business_categories bc join public.categories c on c.id=bc.category_id
  where bc.business_id='$second'")" = plumbers ]
[ "$(query "select count(*) from public.businesses where id='$first' and not is_active and reviews_count=1")" = 1 ]
[ "$(query "select (select count(*) from public.reviews where business_id='$first'),
                   (select count(*) from public.bookmarks where business_id='$first'),
                   (select count(*) from qmaps_private.media where business_id='$first')")" = '1|1|1' ]
report already_withdrawn 0 1 0 2 publish open "$open_batch" "$open_marker"
sh "$import_dir/stage-flexs-directory.sh" open "$fixtures/open.csv" >/dev/null
new_marker=$(query "select staged_at from qmaps_ops.flexs_directory_snapshots where source_family='open'")
refused '4 protected inactive/historic rows' publish open "$open_batch-try-again" "$new_marker"
report withdrawn 0 0 1 0 withdraw odbl "$odbl_batch"
[ "$(query "select to_jsonb(b) from public.businesses b where id in ('$pilot','$own') order by id")" = "$unrelated" ]
export_identities
[ "$(grep -c "^$prefix" "$fixtures/export.csv")" = 3 ]
if grep -q "^$first," "$fixtures/export.csv"; then echo 'Withdrawn row remains in FLEXS export' >&2; exit 1; fi
echo 'FLEXS bulk operator verified: receipt-bound families, stable identities, no inferred details, targeted withdrawal and private ledgers'
