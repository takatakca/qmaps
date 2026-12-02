-- Reserve one Checkout generation per listing before asking Stripe to create it.
-- This schema is not exposed through the Data API. Only trusted Edge code may
-- claim or attach a session after authenticating the listing's current owner.
create schema qmaps_billing_private;
revoke all on schema qmaps_billing_private from public, anon, authenticated;
grant usage on schema qmaps_billing_private to service_role;

create table qmaps_billing_private.checkout_attempts (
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
create policy checkout_attempt_service on qmaps_billing_private.checkout_attempts
  for all to service_role using (true) with check (true);
grant select, insert, update on qmaps_billing_private.checkout_attempts to service_role;

create function public.qmaps_claim_checkout_attempt(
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

create function public.qmaps_attach_checkout_session(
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
