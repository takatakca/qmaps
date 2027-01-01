\set ON_ERROR_STOP on
begin;
set local lock_timeout = '5s';

-- Both supported API versions create and edit a customer's review with
-- INSERT ... ON CONFLICT DO UPDATE. Lock the listing before the upsert
-- takes a review lock, even for a body-only edit that skips the rollup.
-- Use the same lock as refresh_business_rating so concurrent reviewers
-- never need to upgrade two shared locks to update the totals.
create function qmaps_private.check_review_attribution()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  manager uuid;
begin
  select b.owner_user_id into manager
    from public.businesses b where b.id=new.business_id and b.is_active
    for no key update;
  if not found then raise no_data_found; end if;
  if manager=new.user_id then
    raise insufficient_privilege using constraint='qmaps_review_own_listing';
  end if;
  return new;
end;
$$;

revoke all on function qmaps_private.check_review_attribution()
  from public,anon,authenticated,qmaps_gateway,service_role;

-- Restrict this check to customer submissions. Imports and historical
-- reviews, moderation, merchant replies and removals are unchanged.
create trigger qmaps_check_review_attribution
  before insert on public.reviews
  for each row when (auth.uid()=new.user_id)
  execute function qmaps_private.check_review_attribution();

commit;
