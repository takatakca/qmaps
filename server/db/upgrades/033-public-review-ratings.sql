\set ON_ERROR_STOP on
begin;
set local lock_timeout = '5s';

-- Prevent the old trigger from writing another rollup during the repair.
-- Plain reads remain available. If another writer already holds a listing
-- lock, fail this transaction rather than waiting while holding the reviews
-- lock (a listing deletion can need to cascade to reviews).
lock table public.reviews in share row exclusive mode;
lock table public.businesses in exclusive mode nowait;

create function qmaps_private.qmaps_public_review_totals(place_id uuid)
returns table(avg_rating numeric, reviews_count integer)
language sql stable set search_path='' as $$
  select coalesce(round(avg(r.rating), 2), 0), count(*)::integer
  from public.reviews r
  where r.business_id=place_id and r.moderation_status in ('visible','trusted');
$$;
revoke all on function qmaps_private.qmaps_public_review_totals(uuid) from public,anon,authenticated,qmaps_gateway,service_role;

create or replace function public.refresh_business_rating()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  old_place uuid;
  new_place uuid;
begin
  if tg_op <> 'INSERT' then
    if old.moderation_status in ('visible','trusted') then old_place := old.business_id; end if;
  end if;
  if tg_op <> 'DELETE' then
    if new.moderation_status in ('visible','trusted') then new_place := new.business_id; end if;
  end if;
  -- Replies, body edits and changes that leave the public contribution
  -- unchanged have no effect on the cached aggregate.
  if old_place is null and new_place is null then return null; end if;
  if old_place=new_place and old.rating=new.rating then return null; end if;

  -- Serialize changes to the same listing (or a pair for a move) without
  -- conflicting with a review insert's foreign-key key-share lock. Compute
  -- totals in a separate statement so a waiter sees newly committed reviews.
  perform 1 from public.businesses b
    where b.id in (old_place,new_place) order by b.id for no key update;

  update public.businesses b set avg_rating=t.avg_rating, reviews_count=t.reviews_count
  from (
    select p.id, totals.*
    from public.businesses p
    cross join lateral qmaps_private.qmaps_public_review_totals(p.id) totals
    where p.id in (old_place,new_place)
  ) t
  where b.id=t.id
    and (b.avg_rating,b.reviews_count) is distinct from (t.avg_rating,t.reviews_count);
  return null;
end;
$$;
-- The already attached trigger continues to run; app roles need no direct
-- EXECUTE on the trigger function or on the aggregate helper.
revoke all on function public.refresh_business_rating() from public,anon,authenticated,qmaps_gateway,service_role;

-- Repair only listings with native non-public reviews. In particular, do
-- not reset imported ratings when a listing has no native reviews.
with affected as (
  select distinct r.business_id from public.reviews r
  where r.moderation_status in ('hidden','needs_review')
)
update public.businesses b set avg_rating=t.avg_rating, reviews_count=t.reviews_count
from affected a
cross join lateral qmaps_private.qmaps_public_review_totals(a.business_id) t
where b.id=a.business_id
  and (b.avg_rating,b.reviews_count) is distinct from (t.avg_rating,t.reviews_count);
commit;
