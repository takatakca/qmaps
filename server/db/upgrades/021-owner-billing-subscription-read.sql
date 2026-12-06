\set ON_ERROR_STOP on
begin;

-- Expose only the owner's own subscription summary, with no table grant.
-- A billing row belonging to a former owner is neither a current plan nor a
-- missing subscription: the API must require review before treating it as free.
create or replace function public.qmaps_read_owned_place_subscription(target_place uuid)
returns table(place_id uuid, plan text, status text, current_period_start timestamptz,
              current_period_end timestamptz, cancel_at_period_end boolean, requires_review boolean)
language sql stable security definer set search_path='' as $$
  select b.id, current.plan, current.status, current.current_period_start, current.current_period_end,
    current.cancel_at_period_end,
    exists (select 1 from public.merchant_subscriptions previous
      where previous.business_id=b.id and previous.user_id<>auth.uid())
  from public.businesses b
  left join public.merchant_subscriptions current on current.business_id=b.id and current.user_id=auth.uid()
  where b.id=target_place and b.owner_user_id=auth.uid();
$$;

revoke all on function public.qmaps_read_owned_place_subscription(uuid) from public,anon,qmaps_gateway;
grant execute on function public.qmaps_read_owned_place_subscription(uuid) to authenticated;
commit;
