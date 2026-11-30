\set ON_ERROR_STOP on
do $classify$
declare
  opts pg_temp.verified_restaurant_options%rowtype;
  prior qmaps_ops.verified_restaurant_category_batches%rowtype;
  has_prior boolean;
  restaurants uuid;
  total integer := 0;
  eligible integer := 0;
  applied integer := 0;
  withdrawn integer := 0;
  absent integer := 0;
  outcome text;
begin
  select * into strict opts from pg_temp.verified_restaurant_options;
  if opts.action <> 'preview' then
    perform pg_advisory_xact_lock(hashtextextended('QMAPS FLEXS basic catalogue staging',0));
  end if;
  select * into prior from qmaps_ops.verified_restaurant_category_batches where batch_id=opts.batch_id;
  has_prior := found;
  if has_prior and opts.input_sha is not null and prior.input_sha<>opts.input_sha then
    raise exception 'This category batch has a different reviewed CSV SHA-256';
  end if;
  if opts.action='withdraw' and not has_prior then
    raise exception 'No applied receipt for this verified restaurant category batch';
  elsif has_prior and prior.withdrawn_at is not null then
    total := prior.input_count;
    absent := prior.applied_count - prior.withdrawn_count;
    outcome := 'already_withdrawn';
  elsif opts.action='withdraw' then
    total := prior.input_count;
    -- This deletes only the operator's overlay, never a merchant category.
    delete from public.qmaps_verified_restaurant_categories where batch_id=opts.batch_id;
    get diagnostics withdrawn=row_count;
    absent := prior.applied_count - withdrawn;
    update qmaps_ops.verified_restaurant_category_batches
      set withdrawn_at=clock_timestamp(),withdrawn_count=withdrawn where batch_id=opts.batch_id;
    outcome := 'withdrawn';
  elsif has_prior then
    total := prior.input_count;
    outcome := 'already_applied';
  else
    select count(*) into total from pg_temp.verified_restaurant_input;
    if total not between 1 and 10000 then
      raise exception 'Verified restaurant category CSV must contain 1 to 10000 rows';
    end if;
    if opts.action='apply' then
      lock table public.businesses, public.business_categories, public.categories in share mode;
      lock table public.business_claims, public.business_claim_requests in share mode;
    end if;
    select id into strict restaurants from public.categories where slug='restaurants' and is_active;
    create temporary table verified_restaurant_plan on commit drop as
      select i.* from pg_temp.verified_restaurant_input i
      where public.qmaps_show_verified_restaurant_category(i.id,i.source_ref,i.reviewed_name_sha256)
      and not exists (select from public.business_claims c where c.business_id=i.id and c.status in ('pending','approved'))
      and not exists (select from public.business_claim_requests c where c.business_id=i.id and c.status in ('pending','approved'))
      and not exists (select from public.qmaps_verified_restaurant_categories a where a.business_id=i.id or a.source_ref=i.source_ref)
      and not exists (
        select from public.businesses b
        where b.id<>i.id and b.attributes #>> '{qmaps_directory_import,source}'='mtl_food'
        and b.attributes #>> '{qmaps_directory_import,external_id}'=i.source_ref);
    select count(*) into eligible from pg_temp.verified_restaurant_plan;
    if opts.action='preview' then
      outcome := 'preview';
    else
      if eligible=0 then raise exception 'No eligible verified restaurant categories; nothing applied'; end if;
      insert into qmaps_ops.verified_restaurant_category_batches(batch_id,input_sha,input_count,applied_count)
        values (opts.batch_id,opts.input_sha,total,eligible);
      insert into public.qmaps_verified_restaurant_categories(business_id,category_id,source_ref,reviewed_name_sha256,batch_id)
        select id,restaurants,source_ref,reviewed_name_sha256,opts.batch_id from pg_temp.verified_restaurant_plan;
      get diagnostics applied=row_count;
      if applied<>eligible then raise exception 'Applied category count did not match the verified plan'; end if;
      outcome := 'applied';
    end if;
  end if;
  insert into pg_temp.verified_restaurant_result values (jsonb_build_object(
    'action',opts.action,'batch',opts.batch_id,'status',outcome,'input',total,'eligible',eligible,
    'applied',applied,'skipped',case when has_prior then prior.input_count-prior.applied_count else total-eligible end,
    'withdrawn',withdrawn,'already_absent',absent));
end;
$classify$;
select value from pg_temp.verified_restaurant_result;
