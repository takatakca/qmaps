-- Record only verified, irreversible Stripe states. Existing UI states can
-- include reversible pauses, so leave the marker absent on historical rows.
alter table public.merchant_subscriptions
  add column stripe_terminal_status text check (stripe_terminal_status in ('canceled', 'incomplete_expired'));

grant select (stripe_terminal_status), insert (stripe_terminal_status), update (stripe_terminal_status)
  on public.merchant_subscriptions to service_role;

-- Keep the same RPC signature, receipt transaction and service-only execution grants.
create or replace function public.qmaps_apply_stripe_billing_event(
  p_event_id text,
  p_event_type text,
  p_business_id uuid,
  p_user_id uuid,
  p_metadata jsonb,
  p_subscription jsonb default null
) returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if nullif(btrim(p_event_id), '') is null then
    raise invalid_parameter_value using message = 'Stripe event ID is required';
  end if;

  insert into public.merchant_billing_events
    (business_id, user_id, event_type, provider, provider_event_id, metadata)
  values (p_business_id, p_user_id, p_event_type, 'stripe', p_event_id, p_metadata)
  on conflict (provider_event_id)
    where provider = 'stripe' and provider_event_id is not null
    do nothing;

  if not found then
    return false;
  end if;

  if p_subscription is not null then
    insert into public.merchant_subscriptions as stored (
      business_id, user_id, plan, status, provider, provider_customer_id,
      provider_subscription_id, current_period_start, current_period_end,
      cancel_at_period_end, stripe_terminal_status
    )
    values (
      p_business_id, p_user_id, p_subscription->>'plan', p_subscription->>'status',
      'stripe', p_subscription->>'provider_customer_id',
      p_subscription->>'provider_subscription_id',
      (p_subscription->>'current_period_start')::timestamptz,
      (p_subscription->>'current_period_end')::timestamptz,
      coalesce((p_subscription->>'cancel_at_period_end')::boolean, false),
      case
        when nullif(btrim(p_subscription->>'provider_subscription_id'), '') is null then null
        when p_subscription->>'status' = 'canceled' and p_subscription->>'raw_stripe_status' = 'canceled'
          then 'canceled'
        when p_subscription->>'status' = 'incomplete' and p_subscription->>'raw_stripe_status' = 'incomplete_expired'
          then 'incomplete_expired'
      end
    )
    on conflict (business_id) do update
      set user_id = excluded.user_id,
          plan = excluded.plan,
          status = excluded.status,
          provider = excluded.provider,
          provider_customer_id = excluded.provider_customer_id,
          provider_subscription_id = excluded.provider_subscription_id,
          current_period_start = excluded.current_period_start,
          current_period_end = excluded.current_period_end,
          cancel_at_period_end = excluded.cancel_at_period_end,
          stripe_terminal_status = excluded.stripe_terminal_status
      where (
        -- Preserve the existing protection from terminal events for an older subscription.
        (
          excluded.status is distinct from 'canceled'
          and (
            excluded.status is distinct from 'incomplete'
            or (p_subscription->>'raw_stripe_status') is distinct from 'incomplete_expired'
          )
        )
          or stored.provider is distinct from 'stripe'
          or nullif(btrim(stored.provider_subscription_id), '') is null
          or stored.provider_subscription_id is not distinct from excluded.provider_subscription_id
      ) and (
        -- The locked row carries the verified terminal state even when the
        -- delayed event's Stripe lookup preceded the terminal event.
        stored.stripe_terminal_status is null
          or stored.provider is distinct from 'stripe'
          or stored.provider_subscription_id is distinct from excluded.provider_subscription_id
          or stored.stripe_terminal_status is not distinct from excluded.stripe_terminal_status
      );
  end if;

  return true;
end;
$$;
