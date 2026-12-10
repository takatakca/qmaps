\set ON_ERROR_STOP on
begin;

-- Keep the owner projection and grants from 021. Only expose the already
-- verified terminal Stripe state from 022, not the underlying billing record.
create or replace function public.qmaps_read_owned_place_subscription(target_place uuid)
returns table(place_id uuid, plan text, status text, current_period_start timestamptz,
              current_period_end timestamptz, cancel_at_period_end boolean, requires_review boolean)
language sql stable security definer set search_path='' as $$
  select b.id, current.plan,
    case when current.provider='stripe' and current.status='incomplete' and current.stripe_terminal_status='incomplete_expired'
      then 'incomplete_expired' else current.status end,
    current.current_period_start, current.current_period_end, current.cancel_at_period_end,
    exists (select 1 from public.merchant_subscriptions previous
      where previous.business_id=b.id and previous.user_id<>auth.uid())
  from public.businesses b
  left join public.merchant_subscriptions current on current.business_id=b.id and current.user_id=auth.uid()
  where b.id=target_place and b.owner_user_id=auth.uid();
$$;

commit;
