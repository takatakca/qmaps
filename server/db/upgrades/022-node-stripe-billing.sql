\set ON_ERROR_STOP on
begin;
-- Standalone upgrades run numbered migrations, not the historical installer.
-- Refresh the exact billing prerequisites here for existing volumes as well as
-- fresh installs; retain the historical transaction and terminal-state rules.
create unique index if not exists uq_merchant_billing_events_stripe_event
  on public.merchant_billing_events(provider_event_id)
  where provider='stripe' and provider_event_id is not null;
drop policy if exists "Reserve Stripe billing receipts for service writes" on public.merchant_billing_events;
create policy "Reserve Stripe billing receipts for service writes"
  on public.merchant_billing_events as restrictive for insert to authenticated
  with check (lower(btrim(provider)) is distinct from 'stripe');
-- Record only verified, irreversible Stripe states. Existing UI states can
-- include reversible pauses, so leave the marker absent on historical rows.
alter table public.merchant_subscriptions
  add column if not exists stripe_terminal_status text check (stripe_terminal_status in ('canceled', 'incomplete_expired'));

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

-- Reserve one Checkout generation per listing before asking Stripe to create it.
-- This schema is not exposed through the Data API. Only trusted Edge code may
-- claim or attach a session after authenticating the listing's current owner.
create schema if not exists qmaps_billing_private;
revoke all on schema qmaps_billing_private from public, anon, authenticated;
grant usage on schema qmaps_billing_private to service_role;

create table if not exists qmaps_billing_private.checkout_attempts (
  business_id uuid primary key references public.businesses(id) on delete cascade,
  attempt_id uuid not null,
  user_id uuid not null,
  plan text not null check (plan in ('starter', 'pro', 'premium')),
  price_id text not null,
  return_origin text not null,
  customer_id text,
  expires_at bigint not null,
  retry_before bigint not null,
  session_id text,
  configuration_fingerprint text not null check (configuration_fingerprint ~ '^[0-9a-f]{64}$'),
  contract_version integer not null default 1
);
alter table qmaps_billing_private.checkout_attempts enable row level security;
drop policy if exists checkout_attempt_service on qmaps_billing_private.checkout_attempts;
create policy checkout_attempt_service on qmaps_billing_private.checkout_attempts
  for all to service_role using (true) with check (true);
grant select, insert, update on qmaps_billing_private.checkout_attempts to service_role;

create or replace function public.qmaps_claim_checkout_attempt(
  p_business_id uuid, p_user_id uuid, p_plan text, p_price_id text,
  p_return_origin text, p_customer_id text, p_expected_subscription jsonb, p_configuration_fingerprint text,
  p_previous_attempt_id uuid default null, p_previous_session_id text default null,
  p_retirement text default null
) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  current_subscription jsonb;
  attempt qmaps_billing_private.checkout_attempts;
  same_context boolean;
  matches_previous boolean;
  -- Checkout accepts an absolute expiry from 30 minutes to 24 hours after
  -- creation. Keep the immutable expiry inside Stripe's idempotency window,
  -- even if a queued POST were transmitted after that key has been pruned.
  deadline bigint := floor(extract(epoch from clock_timestamp()))::bigint + 23 * 3600;
begin
  if public.user_owns_business(p_user_id, p_business_id) is not true then
    return '{"outcome":"owner_changed"}';
  end if;

  if p_plan not in ('starter', 'pro', 'premium') or p_plan is null
    or nullif(btrim(p_price_id), '') is null or p_return_origin not like 'https://%' or p_return_origin is null
    or p_configuration_fingerprint is null or p_configuration_fingerprint !~ '^[0-9a-f]{64}$'
    or (p_previous_attempt_id is not null and (
      p_retirement is null or p_retirement not in ('expired', 'reconciled_terminal')
      or (p_retirement = 'expired' and p_previous_session_id is null)
      or (p_retirement = 'reconciled_terminal'
          and nullif(btrim(p_expected_subscription->>'provider_subscription_id'), '') is null)
    )) then
    raise invalid_parameter_value;
  end if;

  insert into qmaps_billing_private.checkout_attempts
    (business_id, attempt_id, user_id, plan, price_id, return_origin, customer_id, expires_at, retry_before, configuration_fingerprint)
  values (p_business_id, gen_random_uuid(), p_user_id, p_plan, p_price_id, p_return_origin,
          p_customer_id, deadline, deadline - 35 * 60, p_configuration_fingerprint)
  on conflict (business_id) do nothing;

  select a.* into strict attempt from qmaps_billing_private.checkout_attempts a
    where a.business_id = p_business_id for update;
  if public.user_owns_business(p_user_id, p_business_id) is not true then
    -- Roll back a just-inserted reservation if ownership changed before claim.
    raise serialization_failure using message = 'Checkout owner changed';
  end if;
  -- An arriving webhook may have confirmed a subscription after Edge first
  -- read the row. Never open Checkout against a different billing context.
  select jsonb_build_object('user_id', s.user_id, 'provider', s.provider,
    'provider_customer_id', s.provider_customer_id, 'provider_subscription_id', s.provider_subscription_id)
    into current_subscription
    from public.merchant_subscriptions s where s.business_id = p_business_id;
  if current_subscription is distinct from p_expected_subscription then
    -- The INSERT above must not leave a reservation from a stale read.
    -- Roll back the RPC statement, including any uncommitted reservation.
    raise serialization_failure using message = 'Checkout billing context changed';
  end if;

  same_context := attempt.user_id = p_user_id and attempt.configuration_fingerprint = p_configuration_fingerprint;
  matches_previous := p_previous_attempt_id is not null and attempt.attempt_id = p_previous_attempt_id
    and attempt.session_id is not distinct from p_previous_session_id;
  if not same_context then
    if attempt.session_id is null then
      return jsonb_build_object('outcome', case when attempt.user_id <> p_user_id
        then 'owner_changed' else 'configuration_changed' end);
    end if;
    if not matches_previous or (
      p_retirement is distinct from 'expired' and not (
        p_retirement is not distinct from 'reconciled_terminal' and attempt.user_id = p_user_id
        and (p_expected_subscription->>'user_id') is not distinct from p_user_id::text
      )
    ) then
      -- Only the service may read this old context, strictly to verify that
      -- the exact session expired or the same owner's reconciled subscription
      -- is terminal. Never supply the session URL or configuration digest.
      return (to_jsonb(attempt) - 'configuration_fingerprint') || '{"outcome":"foreign_known"}'::jsonb;
    end if;
  end if;

  if matches_previous then
    update qmaps_billing_private.checkout_attempts a
      set attempt_id = gen_random_uuid(), user_id = p_user_id, plan = p_plan, price_id = p_price_id,
          return_origin = p_return_origin, customer_id = p_customer_id, expires_at = deadline,
          retry_before = deadline - 35 * 60, session_id = null, contract_version = 1,
          configuration_fingerprint = p_configuration_fingerprint
      where a.business_id = p_business_id and a.attempt_id = p_previous_attempt_id
      returning a.* into strict attempt;
  end if;

  return (to_jsonb(attempt) - 'configuration_fingerprint') || '{"outcome":"ready"}'::jsonb;
end;
$$;

create or replace function public.qmaps_attach_checkout_session(
  p_business_id uuid, p_user_id uuid, p_attempt_id uuid, p_session_id text, p_configuration_fingerprint text
) returns boolean
language plpgsql security invoker set search_path = ''
as $$
begin
  if public.user_owns_business(p_user_id, p_business_id) is not true
    or p_session_id is null or p_session_id !~ '^cs_[A-Za-z0-9_]+$' then
    return false;
  end if;
  update qmaps_billing_private.checkout_attempts a
    set session_id = p_session_id
    where a.business_id = p_business_id and a.user_id = p_user_id and a.attempt_id = p_attempt_id
      and a.configuration_fingerprint = p_configuration_fingerprint
      and (a.session_id is null or a.session_id = p_session_id)
      and public.user_owns_business(p_user_id, p_business_id);
  return found;
end;
$$;

revoke all on function public.qmaps_claim_checkout_attempt(uuid,uuid,text,text,text,text,jsonb,text,uuid,text,text)
  from public, anon, authenticated;
revoke all on function public.qmaps_attach_checkout_session(uuid,uuid,uuid,text,text)
  from public, anon, authenticated;
grant execute on function public.qmaps_claim_checkout_attempt(uuid,uuid,text,text,text,text,jsonb,text,uuid,text,text)
  to service_role;
grant execute on function public.qmaps_attach_checkout_session(uuid,uuid,uuid,text,text)
  to service_role;

-- The production Sandbox adapter is separately allowlisted in trusted Edge
-- configuration. Recheck its private fixture and current owner in the same
-- transaction as the receipt, so a delayed webhook cannot cross a transfer
-- or publish test billing onto a live listing. Normal billing is unchanged.
create or replace function public.qmaps_apply_stripe_sandbox_billing_event(
  p_event_id text,
  p_event_type text,
  p_business_id uuid,
  p_user_id uuid,
  p_metadata jsonb,
  p_subscription jsonb default null
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_owner uuid;
  publicly_active boolean;
  billing_owner uuid;
begin
  -- FOR UPDATE also serializes ownership/publication changes and foreign-key
  -- inserts against this exact listing. Keep it until the delegated write ends.
  select b.owner_user_id, b.is_active into current_owner, publicly_active
    from public.businesses b where b.id = p_business_id for update;
  if not found or p_user_id is null or current_owner is distinct from p_user_id
    or publicly_active is distinct from false then
    raise insufficient_privilege using message = 'Sandbox billing requires its private owned fixture';
  end if;

  select s.user_id into billing_owner from public.merchant_subscriptions s
    where s.business_id = p_business_id for update;
  if found and billing_owner is distinct from p_user_id then
    raise insufficient_privilege using message = 'Sandbox billing ownership changed';
  end if;

  -- Preserve the existing atomic receipt, duplicate and terminal-state rules.
  -- Scope checks precede duplicate handling, including receipt-only events.
  return public.qmaps_apply_stripe_billing_event(
    p_event_id, p_event_type, p_business_id, p_user_id, p_metadata, p_subscription
  );
end;
$$;

revoke all on function public.qmaps_apply_stripe_sandbox_billing_event(text, text, uuid, uuid, jsonb, jsonb)
  from public, anon, authenticated;
grant execute on function public.qmaps_apply_stripe_sandbox_billing_event(text, text, uuid, uuid, jsonb, jsonb)
  to service_role;

-- Reassert the service-only legacy entry point. The Node gateway receives
-- only the private narrow wrappers below, never this role or direct table DML.
revoke all on function public.qmaps_apply_stripe_billing_event(text,text,uuid,uuid,jsonb,jsonb)
  from public,anon,authenticated,qmaps_gateway;
grant execute on function public.qmaps_apply_stripe_billing_event(text,text,uuid,uuid,jsonb,jsonb) to service_role;
grant select (id,provider,provider_event_id),
  insert (business_id,user_id,event_type,provider,provider_event_id,metadata)
  on public.merchant_billing_events to service_role;
grant select (business_id,user_id,plan,status,provider,provider_customer_id,provider_subscription_id,
    current_period_start,current_period_end,cancel_at_period_end),
  insert (business_id,user_id,plan,status,provider,provider_customer_id,provider_subscription_id,
    current_period_start,current_period_end,cancel_at_period_end),
  update (user_id,plan,status,provider,provider_customer_id,provider_subscription_id,
    current_period_start,current_period_end,cancel_at_period_end)
  on public.merchant_subscriptions to service_role;
revoke all on function public.qmaps_claim_checkout_attempt(uuid,uuid,text,text,text,text,jsonb,text,uuid,text,text),
  public.qmaps_attach_checkout_session(uuid,uuid,uuid,text,text),
  public.qmaps_apply_stripe_sandbox_billing_event(text,text,uuid,uuid,jsonb,jsonb) from qmaps_gateway;

-- Identity is supplied only by the authenticated Node handler; these functions
-- are not executable by anon/authenticated, including application admins.
create or replace function qmaps_private.billing_read_business(actor uuid,target_place uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id',b.id,'owner_user_id',b.owner_user_id,'name',b.name,'is_active',b.is_active)
  from public.businesses b where b.id=target_place and b.owner_user_id=actor;
$$;
create or replace function qmaps_private.billing_read_subscription(actor uuid,target_place uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('user_id',s.user_id,'provider',s.provider,
    'provider_customer_id',s.provider_customer_id,'provider_subscription_id',s.provider_subscription_id)
  from public.merchant_subscriptions s
  join public.businesses b on b.id=s.business_id
  where s.business_id=target_place and b.owner_user_id=actor;
$$;

-- Keep the established reservation/attachment contracts, row locks, immutable
-- expiry, fingerprint and billing-context comparisons in the same SQL functions.
create or replace function qmaps_private.billing_claim_checkout(
  p_business_id uuid,p_user_id uuid,p_plan text,p_price_id text,
  p_return_origin text,p_customer_id text,p_expected_subscription jsonb,p_configuration_fingerprint text,
  p_previous_attempt_id uuid default null,p_previous_session_id text default null,p_retirement text default null
) returns jsonb language sql security definer set search_path = '' as $$
  select public.qmaps_claim_checkout_attempt(p_business_id,p_user_id,p_plan,p_price_id,
    p_return_origin,p_customer_id,p_expected_subscription,p_configuration_fingerprint,
    p_previous_attempt_id,p_previous_session_id,p_retirement);
$$;
create or replace function qmaps_private.billing_attach_checkout(
  p_business_id uuid,p_user_id uuid,p_attempt_id uuid,p_session_id text,p_configuration_fingerprint text
) returns boolean language sql security definer set search_path = '' as $$
  select public.qmaps_attach_checkout_session(p_business_id,p_user_id,p_attempt_id,p_session_id,p_configuration_fingerprint);
$$;
create or replace function qmaps_private.billing_stripe_receipt_exists(p_event_id text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.merchant_billing_events
    where provider='stripe' and provider_event_id=p_event_id);
$$;
create or replace function qmaps_private.billing_apply_stripe_event(
  p_event_id text,p_event_type text,p_business_id uuid,p_user_id uuid,
  p_metadata jsonb,p_subscription jsonb,p_production_sandbox boolean
) returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if p_production_sandbox is null then
    raise invalid_parameter_value using message = 'An explicit billing mode is required';
  end if;
  if p_production_sandbox then
    return public.qmaps_apply_stripe_sandbox_billing_event(
      p_event_id,p_event_type,p_business_id,p_user_id,p_metadata,p_subscription);
  end if;
  return public.qmaps_apply_stripe_billing_event(
    p_event_id,p_event_type,p_business_id,p_user_id,p_metadata,p_subscription);
end;
$$;

revoke all on function qmaps_private.billing_read_business(uuid,uuid),
  qmaps_private.billing_read_subscription(uuid,uuid),
  qmaps_private.billing_claim_checkout(uuid,uuid,text,text,text,text,jsonb,text,uuid,text,text),
  qmaps_private.billing_attach_checkout(uuid,uuid,uuid,text,text),
  qmaps_private.billing_stripe_receipt_exists(text),
  qmaps_private.billing_apply_stripe_event(text,text,uuid,uuid,jsonb,jsonb,boolean)
  from public,anon,authenticated,service_role;
grant execute on function qmaps_private.billing_read_business(uuid,uuid),
  qmaps_private.billing_read_subscription(uuid,uuid),
  qmaps_private.billing_claim_checkout(uuid,uuid,text,text,text,text,jsonb,text,uuid,text,text),
  qmaps_private.billing_attach_checkout(uuid,uuid,uuid,text,text),
  qmaps_private.billing_stripe_receipt_exists(text),
  qmaps_private.billing_apply_stripe_event(text,text,uuid,uuid,jsonb,jsonb,boolean)
  to qmaps_gateway;
commit;
