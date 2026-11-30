#!/bin/sh
set -eu
query() { psql -X -Atq -v ON_ERROR_STOP=1 -c "$1"; }
[ "$(query 'select current_database()')" = qmaps_category_overlay_test ] || {
  echo 'Use a disposable qmaps_category_overlay_test database.' >&2; exit 2;
}
here=$(CDPATH= cd -- "$(dirname "$0")/../db/imports" && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
id() { printf 'f8410000-0000-4000-8000-%012d' "$1"; }
sha() { sha256sum "$1" | cut -d ' ' -f 1; }
one=$(id 1) two=$(id 2) wrong=$(id 3) manual=$(id 4) pending=$(id 5) vehicle=$(id 6) observer=$(id 99)
{
 printf '%s\n' 'id,source,source_ref,name,other_name,city,region,province,trade,category_slug,status'
 for j in 1 2 3 4 5 6; do
  printf '%s,mtl_food,%s,Fixture R%s,,Montréal,,QC,Restaurant,,listed\n' "$(id "$j")" "$((800+j))" "$j"
 done
 for pair in '10 rbq' '11 mtl_shops' '12 opc' '13 sit' '14 shb'; do
  set -- $pair
  printf '%s,%s,fixture-%s,Fixture S%s,,Montréal,,QC,Other services,,listed\n' "$(id "$1")" "$2" "$1" "$1"
 done
} >"$tmp/open.csv"
sh "$here/stage-flexs-directory.sh" open "$tmp/open.csv" >/dev/null
stamp=$(query "select staged_at::text from qmaps_ops.flexs_directory_snapshots where source_family='open'")
sh "$here/run-flexs-basic-directory.sh" publish open fixture-open-restaurants "$stamp" >/dev/null
query "
  insert into public.business_categories(business_id,category_id)
    select '$manual',id from public.categories where slug='electricians';
  insert into auth.users(id) values ('$observer');
  insert into public.business_claim_requests(business_id,user_id,contact_name,business_email)
    values ('$pending','$observer','Recette','qa@example.invalid');
" >/dev/null
{
 printf '%s\n' 'id,source_ref,reviewed_name_sha256'
 for j in 1 2 3 4 5; do
  label="Fixture R$j"
  [ "$j" -ne 3 ] || label='Different reviewed name'
  digest=$(printf '%s' "$label" | sha256sum | cut -d ' ' -f 1)
  printf '%s,%s,%s\n' "$(id "$j")" "$((800+j))" "$digest"
 done
} >"$tmp/reviewed.csv"
file="$tmp/reviewed.csv"; checksum=$(sha "$file")
batch=fixture-reviewed-restaurants
guest_links() {
 rows=$(query "set role anon; select count(*) from public.qmaps_effective_directory_categories
  where business_id='$1' and category_id=(select id from public.categories where slug='$2')")
 [ "$rows" = "$3" ]
}
report() (
 expected=$1; sql_predicate=$2
 shift 2
 result=$(sh "$here/run-verified-restaurant-categories.sh" "$@")
 [ "$(psql -X -Atq -v ON_ERROR_STOP=1 -v expected="$expected" -v result="$result" <<SQL
select 1 from (select :'result'::jsonb as r) j where r->>'status'=:'expected' and $sql_predicate;
SQL
 )" = 1 ]
)
guest_links "$one" restaurants 0
report preview "r->>'input'='5' and r->>'eligible'='2' and r->>'skipped'='3' and r->>'applied'='0'" preview "$batch" "$file" "$checksum"
[ "$(query 'select count(*) from public.qmaps_verified_restaurant_categories')" = 0 ]
[ "$(query 'select count(*) from qmaps_ops.verified_restaurant_category_batches')" = 0 ]
report applied "r->>'eligible'='2' and r->>'applied'='2'" apply "$batch" "$file" "$checksum"
report already_applied "r->>'applied'='0'" apply "$batch" "$file" "$checksum"
# The migration transaction can have committed before the runner recorded its
# ledger row. An exact replay must retain an applied overlay and its permissions.
psql -X -q -v ON_ERROR_STOP=1 -f "$here/../upgrades/009-verified-restaurant-categories.sql" >/dev/null
[ "$(query 'select count(*) from public.qmaps_verified_restaurant_categories')" = 2 ]

for business in "$one" "$two"; do guest_links "$business" restaurants 1; done
for business in "$wrong" "$manual" "$pending" "$vehicle"; do guest_links "$business" restaurants 0; done
guest_links "$manual" electricians 1
[ "$(query "select count(*) from public.business_categories where business_id in ('$one','$two')")" = 0 ]
if PGOPTIONS='-c role=anon' sh "$here/run-verified-restaurant-categories.sh" preview "$batch" "$file" "$checksum" >"$tmp/refuse" 2>&1; then
 echo 'Anonymous operator invocation was not rejected.' >&2; exit 1
fi
if sh "$here/run-verified-restaurant-categories.sh" preview "$batch" "$file" "$(printf '%064d' 0)" >"$tmp/refuse" 2>&1; then
 echo 'Incorrect reviewed manifest digest was not rejected.' >&2; exit 1
fi
query "insert into public.business_categories (business_id,category_id)
 select '$two',id from public.categories where slug='electricians'" >/dev/null
guest_links "$two" restaurants 0
guest_links "$two" electricians 1
query "update public.businesses set owner_user_id='$observer',is_claimed=true where id='$two'" >/dev/null
guest_links "$two" restaurants 0
sh "$here/run-flexs-basic-directory.sh" withdraw open fixture-open-restaurants >"$tmp/base-withdraw.json"
[ "$(query "select is_active from public.businesses where id='$one'")" = f ]
[ "$(query "select is_active from public.businesses where id='$two'")" = t ]
guest_links "$one" restaurants 0
report withdrawn "r->>'withdrawn'='2'" withdraw "$batch"
report already_withdrawn "r->>'applied'='0'" apply "$batch" "$file" "$checksum"
guest_links "$two" electricians 1
[ "$(query 'select count(*) from public.qmaps_verified_restaurant_categories')" = 0 ]
echo 'Verified restaurant categories passed: exact input, guest fallback, claim/merchant precedence, catalogue rollback and separate replay-safe removal'
