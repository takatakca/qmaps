\set ON_ERROR_STOP on
begin;

-- Machine-reviewed source overlays sit outside merchant categories and all
-- catalogue and pin fingerprints. This migration publishes no classifications.
create table if not exists qmaps_ops.verified_restaurant_category_batches (
  batch_id text primary key check (batch_id ~ '^[a-z0-9][a-z0-9-]{0,79}$'),
  input_sha text not null check (input_sha ~ '^[0-9a-f]{64}$'),
  input_count integer not null check (input_count between 1 and 10000),
  applied_count integer not null check (applied_count between 1 and input_count),
  applied_at timestamptz not null default clock_timestamp(),
  withdrawn_at timestamptz,
  withdrawn_count integer,
  check ((withdrawn_at is null and withdrawn_count is null) or
         (withdrawn_at is not null and withdrawn_count between 0 and applied_count))
);
revoke all on qmaps_ops.verified_restaurant_category_batches from public, anon, authenticated, qmaps_gateway, service_role;

create table if not exists public.qmaps_verified_restaurant_categories (
  business_id uuid primary key references public.businesses (id) on delete cascade,
  category_id uuid not null references public.categories (id) on delete cascade,
  source_ref text not null unique check (source_ref ~ '^[1-9][0-9]{0,19}$'),
  reviewed_name_sha256 text not null check (reviewed_name_sha256 ~ '^[a-f0-9]{64}$'),
  batch_id text not null references qmaps_ops.verified_restaurant_category_batches(batch_id)
);
revoke all on public.qmaps_verified_restaurant_categories from public, anon, authenticated, qmaps_gateway, service_role;
grant select (business_id, category_id)
  on public.qmaps_verified_restaurant_categories to anon, authenticated;
alter table public.qmaps_verified_restaurant_categories enable row level security;

create or replace function public.qmaps_show_verified_restaurant_category(
  place uuid, reference text, expected_name text
) returns boolean language sql stable security invoker set search_path = '' as $check$
  select exists (
    select 1 from public.businesses b
    where b.id = place and b.is_active and b.status in ('open','temporarily_closed','seasonal')
      and b.owner_user_id is null and not b.is_claimed
      and b.city = 'Montréal' and b.country = 'CA'
      and b.attributes #>> '{qmaps_directory_import,source}' = 'mtl_food'
      and b.attributes #>> '{qmaps_directory_import,external_id}' = reference
      and b.attributes #>> '{qmaps_directory_import,licence}' = 'CC-BY-4.0'
      and encode(sha256(convert_to(b.name,'UTF8')),'hex') = expected_name
      and not exists (
        select 1 from public.business_categories assigned where assigned.business_id=b.id)
  );
$check$;
revoke all on function public.qmaps_show_verified_restaurant_category(uuid,text,text) from public;
grant execute on function public.qmaps_show_verified_restaurant_category(uuid,text,text) to anon, authenticated;

drop policy if exists "Read only current eligible restaurant overlays" on public.qmaps_verified_restaurant_categories;
create policy "Read only current eligible restaurant overlays" on public.qmaps_verified_restaurant_categories
  for select to anon, authenticated
  using (public.qmaps_show_verified_restaurant_category(business_id,source_ref,reviewed_name_sha256));

create or replace view public.qmaps_effective_directory_categories with (security_invoker = true) as
  select business_id, category_id from public.business_categories
  union all
  select v.business_id, v.category_id
  from public.qmaps_verified_restaurant_categories v
  join public.categories c on c.id=v.category_id and c.is_active and c.slug='restaurants';

revoke all on public.qmaps_effective_directory_categories from public, anon, authenticated, qmaps_gateway, service_role;
grant select on public.qmaps_effective_directory_categories to anon, authenticated;

commit;
