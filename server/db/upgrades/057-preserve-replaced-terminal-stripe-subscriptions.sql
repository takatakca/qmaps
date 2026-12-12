\set ON_ERROR_STOP on
begin;

-- Retain only previously verified terminal Stripe IDs whose subscription was
-- replaced for that listing. Keep them outside all owner projections.
create table if not exists qmaps_billing_private.replaced_terminal_stripe_subscriptions (
  business_id uuid not null references public.businesses(id) on delete cascade,
  provider_subscription_id text not null,
  primary key (business_id, provider_subscription_id)
);
alter table qmaps_billing_private.replaced_terminal_stripe_subscriptions enable row level security;
revoke all on qmaps_billing_private.replaced_terminal_stripe_subscriptions from public, anon, authenticated;
grant select, insert on qmaps_billing_private.replaced_terminal_stripe_subscriptions to service_role;
drop policy if exists replaced_terminal_stripe_subscriptions_service on qmaps_billing_private.replaced_terminal_stripe_subscriptions;
create policy replaced_terminal_stripe_subscriptions_service
  on qmaps_billing_private.replaced_terminal_stripe_subscriptions for all to service_role using (true) with check (true);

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
declare
  incoming_subscription_id text := p_subscription->>'provider_subscription_id';
  replaced_terminal_subscription_id text;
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
    if nullif(btrim(incoming_subscription_id), '') is not null then
      -- Serialize Stripe projections for this listing, including the first
      -- insert before there is a subscription row to lock. The receipt above
      -- stays in the same transaction even when a stale projection is skipped.
      perform pg_advisory_xact_lock(hashtextextended('qmaps.stripe.subscription:' || p_business_id::text, 0));

      if exists (select 1 from qmaps_billing_private.replaced_terminal_stripe_subscriptions retired
        where retired.business_id = p_business_id and retired.provider_subscription_id = incoming_subscription_id) then
        return true;
      end if;

      select current.provider_subscription_id into replaced_terminal_subscription_id
      from public.merchant_subscriptions current
      where current.business_id = p_business_id and current.provider = 'stripe'
        and current.stripe_terminal_status is not null
        and current.provider_subscription_id <> incoming_subscription_id
      for update;
    end if;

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

    -- Only a successful replacement retires the old verified-terminal ID.
    -- Record it privately so a webhook that already read its old state can
    -- finish with a receipt without restoring its subscription projection.
    if found and replaced_terminal_subscription_id is not null then
      insert into qmaps_billing_private.replaced_terminal_stripe_subscriptions (business_id, provider_subscription_id)
      values (p_business_id, replaced_terminal_subscription_id)
      on conflict (business_id, provider_subscription_id) do nothing;
    end if;
  end if;

  return true;
end;
$$;

commit;
