\set ON_ERROR_STOP on
begin;

-- A Stripe pause is reversible. Keep its verified marker separate from the
-- stored status so existing billing decisions keep their current behavior.
-- Historical rows lack the provider state needed to distinguish a pause.
alter table public.merchant_subscriptions
  add column stripe_paused boolean not null default false;
grant select (stripe_paused), insert (stripe_paused), update (stripe_paused)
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
      cancel_at_period_end, stripe_terminal_status, stripe_paused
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
      end,
      coalesce(nullif(btrim(incoming_subscription_id), '') is not null
        and p_subscription->>'status' = 'canceled' and p_subscription->>'raw_stripe_status' = 'paused', false)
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
          stripe_terminal_status = excluded.stripe_terminal_status,
          stripe_paused = excluded.stripe_paused or (
            -- A legacy canceled projection is ambiguous without Stripe's raw status.
            stored.stripe_paused
            and stored.provider is not distinct from excluded.provider
            and nullif(btrim(stored.provider_subscription_id), '') is not null
            and stored.provider_subscription_id is not distinct from excluded.provider_subscription_id
            and excluded.status = 'canceled'
            and p_subscription->>'raw_stripe_status' is null
          )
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

-- Retain the owner function's signature, grants and reduced projection.
create or replace function public.qmaps_read_owned_place_subscription(target_place uuid)
returns table(place_id uuid, plan text, status text, current_period_start timestamptz,
              current_period_end timestamptz, cancel_at_period_end boolean, requires_review boolean)
language sql stable security definer set search_path='' as $$
  select b.id, current.plan,
    case
      when current.provider='stripe' and current.status='canceled' and current.stripe_terminal_status is null and current.stripe_paused
        then 'paused'
      when current.provider='stripe' and current.status='incomplete' and current.stripe_terminal_status='incomplete_expired'
        then 'incomplete_expired'
      else current.status
    end,
    current.current_period_start, current.current_period_end, current.cancel_at_period_end,
    exists (select 1 from public.merchant_subscriptions previous
      where previous.business_id=b.id and previous.user_id<>auth.uid())
  from public.businesses b
  left join public.merchant_subscriptions current on current.business_id=b.id and current.user_id=auth.uid()
  where b.id=target_place and b.owner_user_id=auth.uid();
$$;

commit;
