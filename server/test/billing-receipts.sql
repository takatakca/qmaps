\set ON_ERROR_STOP on
begin;

select gen_random_uuid() as merchant_id, gen_random_uuid() as second_merchant_id, gen_random_uuid() as admin_id \gset
insert into auth.users(id) values (:'merchant_id'), (:'second_merchant_id'), (:'admin_id');
insert into public.user_roles(user_id, role) values (:'admin_id', 'admin');
insert into public.businesses(name, city, address, owner_user_id)
  values ('Fiche de recette facturation', 'Laval', 'Adresse de recette', :'merchant_id')
  returning id as listing_id \gset
insert into public.businesses(name, city, address, owner_user_id)
  values ('Deuxième fiche de recette facturation', 'Laval', 'Adresse de recette B', :'second_merchant_id')
  returning id as second_listing_id \gset
select set_config('qmaps.billing_test_listing_id', :'listing_id', true);
select set_config('qmaps.billing_test_merchant_id', :'merchant_id', true);
select set_config('qmaps.billing_test_second_listing_id', :'second_listing_id', true);
select set_config('qmaps.billing_test_second_merchant_id', :'second_merchant_id', true);

-- Grant INSERT within the test so it exercises RLS even when a gateway
-- exposes the table. The grants and fixture rows are rolled back.
grant select, insert on public.merchant_billing_events to authenticated;
grant select on public.merchant_subscriptions to authenticated;
alter role service_role bypassrls;

do $$
begin
  if has_function_privilege('anon', 'public.qmaps_apply_stripe_billing_event(text,text,uuid,uuid,jsonb,jsonb)', 'execute') then
    raise exception 'Anonymous users can execute the Stripe billing function';
  end if;
end;
$$;

set local role authenticated;
select set_config('qmaps.user_id', :'merchant_id', true);
insert into public.merchant_billing_events(business_id, event_type) values (:'listing_id', 'manual_credit');
do $$
begin
  insert into public.merchant_billing_events(business_id, event_type, provider)
    values (current_setting('qmaps.billing_test_listing_id')::uuid, 'receipt_fixture', 'stripe');
  raise exception 'Authenticated merchant was allowed to write a Stripe receipt';
exception when insufficient_privilege then null;
end;
$$;

select set_config('qmaps.user_id', :'admin_id', true);
insert into public.merchant_billing_events(business_id, event_type) values (:'listing_id', 'manual_credit');
do $$
begin
  insert into public.merchant_billing_events(business_id, event_type, provider)
    values (current_setting('qmaps.billing_test_listing_id')::uuid, 'receipt_fixture', ' Stripe ');
  raise exception 'Authenticated admin was allowed to write a Stripe receipt';
exception when insufficient_privilege then null;
end;
$$;
do $$
begin
  perform public.qmaps_apply_stripe_billing_event(
    'evt_untrusted', 'invoice.paid', current_setting('qmaps.billing_test_listing_id')::uuid,
    current_setting('qmaps.billing_test_merchant_id')::uuid, '{}'::jsonb
  );
  raise exception 'Authenticated admin was allowed to call the Stripe billing function';
exception when insufficient_privilege then null;
end;
$$;

reset role;
-- The reservation isn't a billing receipt or entitlement. Its private
-- row provides a shared generation and is inaccessible to API account roles.
do $$
begin
  if has_schema_privilege('anon', 'qmaps_billing_private', 'usage')
    or has_schema_privilege('authenticated', 'qmaps_billing_private', 'usage')
    or has_function_privilege('anon', 'public.qmaps_claim_checkout_attempt(uuid,uuid,text,text,text,text,jsonb,text,uuid,text,text)', 'execute')
    or has_function_privilege('authenticated', 'public.qmaps_claim_checkout_attempt(uuid,uuid,text,text,text,text,jsonb,text,uuid,text,text)', 'execute')
    or has_function_privilege('anon', 'public.qmaps_attach_checkout_session(uuid,uuid,uuid,text,text)', 'execute')
    or has_function_privilege('authenticated', 'public.qmaps_attach_checkout_session(uuid,uuid,uuid,text,text)', 'execute') then
    raise exception 'A browser role can access the private Checkout reservation';
  end if;
end;
$$;
set local role service_role;
do $$
declare
  listing uuid := current_setting('qmaps.billing_test_listing_id')::uuid;
  other_listing uuid := current_setting('qmaps.billing_test_second_listing_id')::uuid;
  merchant uuid := current_setting('qmaps.billing_test_merchant_id')::uuid;
  other_merchant uuid := current_setting('qmaps.billing_test_second_merchant_id')::uuid;
  fixture_origin constant text := 'https://checkout-qa.test.invalid';
  fingerprint constant text := repeat('a', 64);
  first_attempt jsonb;
  original_id uuid;
  replacement jsonb;
  other_attempt jsonb;
  foreign_attempt jsonb;
begin
  begin
    perform public.qmaps_claim_checkout_attempt(
      listing, merchant, 'starter', 'price_starter_fixture', fixture_origin, null,
      '{"provider_subscription_id":"sub_stale_fixture"}', fingerprint);
    raise exception 'A stale subscription read reserved Checkout';
  exception when serialization_failure then null;
  end;
  if exists (select 1 from qmaps_billing_private.checkout_attempts where business_id = listing) then
    raise exception 'A stale subscription read left a phantom reservation';
  end if;
  first_attempt := public.qmaps_claim_checkout_attempt(
    listing, merchant, 'starter', 'price_starter_fixture', fixture_origin, null, null, fingerprint);
  original_id := (first_attempt->>'attempt_id')::uuid;
  if first_attempt->>'outcome' is distinct from 'ready' or first_attempt ? 'configuration_fingerprint'
    or (first_attempt->>'expires_at')::bigint - (first_attempt->>'retry_before')::bigint is distinct from 35 * 60
    or public.qmaps_claim_checkout_attempt(
      listing, merchant, 'pro', 'price_pro_fixture', fixture_origin, null, null, fingerprint) is distinct from first_attempt then
    raise exception 'Checkout did not preserve one immutable attempt across plan choices';
  end if;
  other_attempt := public.qmaps_claim_checkout_attempt(
    other_listing, other_merchant, 'pro', 'price_pro_fixture', fixture_origin, null, null, fingerprint);
  if (other_attempt->>'attempt_id')::uuid = original_id or not public.qmaps_attach_checkout_session(
    other_listing, other_merchant, (other_attempt->>'attempt_id')::uuid, 'cs_qa_transfer_before', fingerprint) then
    raise exception 'Different merchants shared a Checkout attempt';
  end if;
  perform set_config('qmaps.billing_test_checkout_transfer_attempt', other_attempt->>'attempt_id', true);
  if (public.qmaps_claim_checkout_attempt(
    listing, other_merchant, 'starter', 'price_starter_fixture', fixture_origin, null, null, fingerprint)->>'outcome') is distinct from 'owner_changed'
    or (public.qmaps_claim_checkout_attempt(
    listing, merchant, 'starter', 'price_starter_fixture', fixture_origin, null, null, repeat('b', 64))->>'outcome') is distinct from 'configuration_changed' then
    raise exception 'Checkout returned an attempt for another owner or provider configuration';
  end if;
  if not public.qmaps_attach_checkout_session(listing, merchant, original_id, 'cs_qa_first_fixture', fingerprint) then
    raise exception 'Could not attach the first Checkout session';
  end if;
  if public.qmaps_attach_checkout_session(listing, merchant, original_id, 'cs_qa_wrong_fixture', fingerprint) then
    raise exception 'An attached Checkout session was overwritten';
  end if;
  foreign_attempt := public.qmaps_claim_checkout_attempt(
    listing, merchant, 'pro', 'price_pro_fixture', fixture_origin, null, null, repeat('b', 64));
  if foreign_attempt->>'outcome' is distinct from 'foreign_known' or foreign_attempt ? 'configuration_fingerprint'
    or foreign_attempt ? 'url' or (foreign_attempt->>'attempt_id')::uuid is distinct from original_id
    or public.qmaps_attach_checkout_session(listing, merchant, original_id, 'cs_qa_first_fixture', repeat('b', 64)) then
    raise exception 'Changed configuration reused or exposed Checkout state';
  end if;
  begin
    perform public.qmaps_claim_checkout_attempt(
      listing, merchant, 'pro', 'price_pro_fixture', fixture_origin, null, null, fingerprint,
      original_id, 'cs_qa_first_fixture', fingerprint);
    raise exception 'A rotation without a verified reason was allowed';
  exception when invalid_parameter_value then null;
  end;
  replacement := public.qmaps_claim_checkout_attempt(
    listing, merchant, 'pro', 'price_pro_fixture', fixture_origin, null, null, repeat('b', 64),
    original_id, 'cs_qa_first_fixture', 'expired');
  if (replacement->>'attempt_id')::uuid is not distinct from original_id
    or replacement->>'plan' is distinct from 'pro' or replacement->>'session_id' is not null
    or public.qmaps_claim_checkout_attempt(
      listing, merchant, 'starter', 'price_starter_fixture', fixture_origin, null, null, repeat('b', 64),
      original_id, 'cs_qa_first_fixture', 'expired') is distinct from replacement
    or public.qmaps_attach_checkout_session(listing, merchant, original_id, 'cs_qa_first_fixture', fingerprint) then
    raise exception 'Retirement changed another Checkout generation or reused a stale attachment';
  end if;
end;
$$;
reset role;

insert into public.businesses(name, city, address, owner_user_id)
  values ('Fiche de recette rotation Checkout', 'Laval', 'Adresse de recette C', :'merchant_id')
  returning id as rotation_listing_id \gset
select set_config('qmaps.billing_test_checkout_rotation_listing', :'rotation_listing_id', true);
set local role service_role;
do $$
declare
  listing uuid := current_setting('qmaps.billing_test_checkout_rotation_listing')::uuid;
  merchant uuid := current_setting('qmaps.billing_test_merchant_id')::uuid;
  origin constant text := 'https://checkout-qa.test.invalid';
  new_fingerprint constant text := repeat('b', 64);
  complete_id constant text := 'cs_qa_complete_fixture';
  previous uuid;
  result jsonb;
  expected constant jsonb := jsonb_build_object('user_id', merchant, 'provider', 'stripe',
    'provider_customer_id', 'cus_qa_rotation', 'provider_subscription_id', 'sub_qa_rotation');
begin
  result := public.qmaps_claim_checkout_attempt(
    listing, merchant, 'starter', 'price_starter_fixture', origin, null, null, repeat('a', 64));
  previous := (result->>'attempt_id')::uuid;
  if not public.qmaps_attach_checkout_session(listing, merchant, previous, complete_id, repeat('a', 64)) then
    raise exception 'Could not attach the completed Checkout fixture';
  end if;
  if not public.qmaps_apply_stripe_billing_event('evt_qa_checkout_rotation', 'checkout.session.completed',
    listing, merchant, '{}', expected || '{"plan":"starter","status":"canceled","raw_stripe_status":"canceled"}') then
    raise exception 'Could not record the terminal Stripe subscription fixture';
  end if;
  begin
    perform public.qmaps_claim_checkout_attempt(listing, merchant, 'pro', 'price_pro_fixture', origin,
      'cus_qa_rotation', expected || '{"provider_subscription_id":"sub_other"}', new_fingerprint,
      previous, complete_id, 'reconciled_terminal');
    raise exception 'A mismatched recorded subscription retired Checkout';
  exception when serialization_failure then null;
  end;
  result := public.qmaps_claim_checkout_attempt(listing, merchant, 'pro', 'price_pro_fixture', origin,
    'cus_qa_rotation', expected, new_fingerprint, previous, 'cs_qa_wrong_fixture', 'reconciled_terminal');
  if result->>'outcome' is distinct from 'foreign_known' or (result->>'attempt_id')::uuid is distinct from previous then
    raise exception 'The wrong completed Session ID retired Checkout';
  end if;
  result := public.qmaps_claim_checkout_attempt(listing, merchant, 'pro', 'price_pro_fixture', origin,
    'cus_qa_rotation', expected, new_fingerprint, previous, complete_id, 'reconciled_terminal');
  if result->>'outcome' is distinct from 'ready' or (result->>'attempt_id')::uuid is not distinct from previous
    or result->>'session_id' is not null or result->>'customer_id' is distinct from 'cus_qa_rotation'
    or public.qmaps_claim_checkout_attempt(listing, merchant, 'starter', 'price_starter_fixture', origin,
      'cus_qa_rotation', expected, new_fingerprint, previous, complete_id, 'reconciled_terminal') is distinct from result
    then raise exception 'The exact reconciled rollover failed or a stale generation replaced it';
  end if;
end;
$$;
reset role;

-- A new owner may retire the old attempt only after the precise expired
-- session has been verified by the trusted provider adapter.
update public.businesses set owner_user_id = :'merchant_id' where id = :'second_listing_id';
set local role service_role;
do $$
declare
  listing uuid := current_setting('qmaps.billing_test_second_listing_id')::uuid;
  previous_owner uuid := current_setting('qmaps.billing_test_second_merchant_id')::uuid;
  new_owner uuid := current_setting('qmaps.billing_test_merchant_id')::uuid;
  previous_attempt uuid := current_setting('qmaps.billing_test_checkout_transfer_attempt')::uuid;
  fingerprint constant text := repeat('a', 64);
  result jsonb;
begin
  result := public.qmaps_claim_checkout_attempt(
    listing, new_owner, 'starter', 'price_starter_fixture', 'https://checkout-qa.test.invalid', null, null, fingerprint);
  if result->>'outcome' is distinct from 'foreign_known' or (result->>'user_id')::uuid is distinct from previous_owner
    or public.qmaps_attach_checkout_session(listing, previous_owner, previous_attempt, 'cs_qa_transfer_before', fingerprint) then
    raise exception 'Checkout was reusable by the former owner after transfer';
  end if;
  result := public.qmaps_claim_checkout_attempt(
    listing, new_owner, 'starter', 'price_starter_fixture', 'https://checkout-qa.test.invalid', null, null, fingerprint,
    previous_attempt, 'cs_qa_transfer_before', 'expired');
  if result->>'outcome' is distinct from 'ready' or (result->>'user_id')::uuid is distinct from new_owner
    or (result->>'attempt_id')::uuid is not distinct from previous_attempt
    or result->>'customer_id' is not null or result->>'session_id' is not null then
    raise exception 'Verified expiry did not lead to a clean reservation for the new owner';
  end if;
end;
$$;
reset role;
update public.businesses set owner_user_id = :'second_merchant_id' where id = :'second_listing_id';
\echo QMAPS Checkout reservation preserves one attempt, private access and verified rollover

set local role service_role;
do $$
declare
  listing_id uuid := current_setting('qmaps.billing_test_listing_id')::uuid;
  merchant_id uuid := current_setting('qmaps.billing_test_merchant_id')::uuid;
  subscription jsonb := '{
    "plan":"pro","status":"active","provider_customer_id":"cus_local_handoff_fixture",
    "provider_subscription_id":"sub_local_handoff_fixture","current_period_start":"2026-12-01T00:00:00Z",
    "current_period_end":"2027-01-01T00:00:00Z","cancel_at_period_end":false
  }'::jsonb;
  canceled_subscription jsonb := subscription || '{"status":"canceled","cancel_at_period_end":true}'::jsonb;
begin
  -- Match the receipt contract synthesized by the Checkout/webhook handler test.
  if not public.qmaps_apply_stripe_billing_event(
    'evt_local_checkout_handoff', 'checkout.session.completed', listing_id, merchant_id,
    '{"plan":"pro","raw_type":"checkout.session.completed"}'::jsonb, subscription
  ) then
    raise exception 'New Checkout receipt was not processed';
  end if;
  if public.qmaps_apply_stripe_billing_event(
    'evt_local_checkout_handoff', 'customer.subscription.updated', listing_id, merchant_id,
    '{}'::jsonb, canceled_subscription
  ) then
    raise exception 'Duplicate Stripe receipt was processed';
  end if;
  if not exists (
    select 1 from public.merchant_subscriptions where business_id = listing_id
      and user_id = merchant_id and provider = 'stripe' and plan = 'pro'
      and status = 'active' and not cancel_at_period_end
      and provider_customer_id = 'cus_local_handoff_fixture'
      and provider_subscription_id = 'sub_local_handoff_fixture'
      and current_period_start = '2026-12-01T00:00:00Z'::timestamptz
      and current_period_end = '2027-01-01T00:00:00Z'::timestamptz
  ) then
    raise exception 'Checkout did not store the expected active subscription or its replay changed the state';
  end if;
  if not public.qmaps_apply_stripe_billing_event(
    'evt_invoice', 'invoice.paid', listing_id, merchant_id, '{}'::jsonb
  ) then
    raise exception 'Receipt-only Stripe event was not processed';
  end if;
  begin
    perform public.qmaps_apply_stripe_billing_event(
      'evt_retry', 'customer.subscription.updated', listing_id, merchant_id, '{}'::jsonb, '{}'::jsonb
    );
    raise exception 'Invalid Stripe subscription did not fail';
  exception when not_null_violation then null;
  end;
  if exists (
    select 1 from public.merchant_billing_events where provider = 'stripe' and provider_event_id = 'evt_retry'
  ) then
    raise exception 'Failed subscription write left a success receipt';
  end if;
  if not public.qmaps_apply_stripe_billing_event(
    'evt_retry', 'customer.subscription.updated', listing_id, merchant_id,
    '{}'::jsonb, canceled_subscription
  ) then
    raise exception 'Failed event did not process on retry';
  end if;
end;
$$;
reset role;
do $$
begin
  if (select count(*) from public.merchant_billing_events
       where provider = 'stripe' and provider_event_id = 'evt_local_checkout_handoff'
         and event_type = 'checkout.session.completed'
         and metadata = '{"plan":"pro","raw_type":"checkout.session.completed"}'::jsonb) <> 1 then
    raise exception 'Duplicate delivery changed the original receipt';
  end if;
  if not exists (
    select 1 from public.merchant_subscriptions
    where business_id = current_setting('qmaps.billing_test_listing_id')::uuid
      and user_id = current_setting('qmaps.billing_test_merchant_id')::uuid
      and plan = 'pro' and provider = 'stripe' and status = 'canceled'
      and provider_customer_id = 'cus_local_handoff_fixture' and provider_subscription_id = 'sub_local_handoff_fixture'
      and current_period_start = '2026-12-01T00:00:00Z'::timestamptz
      and current_period_end = '2027-01-01T00:00:00Z'::timestamptz and cancel_at_period_end
  ) then
    raise exception 'Valid retry did not store the Stripe subscription state';
  end if;
end;
$$;
set local role service_role;
do $$
declare
  listing_id uuid := current_setting('qmaps.billing_test_listing_id')::uuid;
  merchant_id uuid := current_setting('qmaps.billing_test_merchant_id')::uuid;
  old_subscription jsonb := '{
    "plan":"pro","status":"canceled","provider_customer_id":"cus_local_handoff_fixture",
    "provider_subscription_id":"sub_local_handoff_fixture","cancel_at_period_end":true
  }'::jsonb;
  replacement jsonb := '{
    "plan":"premium","status":"active","provider_customer_id":"cus_replacement_fixture",
    "provider_subscription_id":"sub_replacement_fixture","current_period_start":"2026-12-02T00:00:00Z",
    "current_period_end":"2027-01-02T00:00:00Z","cancel_at_period_end":false
  }'::jsonb;
  terminal_type text;
  terminal_id text;
begin
  if not public.qmaps_apply_stripe_billing_event(
    'evt_replacement_checkout', 'checkout.session.completed', listing_id, merchant_id,
    '{"plan":"premium"}'::jsonb, replacement
  ) then
    raise exception 'Replacement Checkout was not processed';
  end if;

  foreach terminal_type in array array['customer.subscription.deleted', 'customer.subscription.updated']
  loop
    terminal_id := 'evt_old_terminal_' || replace(terminal_type, '.', '_');
    if not public.qmaps_apply_stripe_billing_event(
      terminal_id, terminal_type, listing_id, merchant_id, '{"plan":"pro"}'::jsonb, old_subscription
    ) then
      raise exception 'The old Stripe event receipt was not recorded';
    end if;
    if (select count(*) from public.merchant_billing_events
        where provider = 'stripe' and provider_event_id = terminal_id) <> 1 then
      raise exception 'A historical terminal Stripe delivery must have one receipt';
    end if;
    if not exists (
      select 1 from public.merchant_subscriptions where business_id = listing_id
        and user_id = merchant_id and provider = 'stripe' and plan = 'premium' and status = 'active'
        and provider_subscription_id = 'sub_replacement_fixture' and provider_customer_id = 'cus_replacement_fixture'
        and current_period_start = '2026-12-02T00:00:00Z'::timestamptz
        and current_period_end = '2027-01-02T00:00:00Z'::timestamptz and not cancel_at_period_end
    ) then
      raise exception 'An old Stripe terminal event replaced a newer active subscription';
    end if;
  end loop;

  if not public.qmaps_apply_stripe_billing_event(
    'evt_old_expired', 'customer.subscription.updated', listing_id, merchant_id, '{"plan":"pro"}'::jsonb,
    old_subscription || '{"status":"incomplete","raw_stripe_status":"incomplete_expired"}'::jsonb
  ) then
    raise exception 'The old expired Stripe event receipt was not recorded';
  end if;
  if not exists (
    select 1 from public.merchant_subscriptions where business_id = listing_id
      and provider_subscription_id = 'sub_replacement_fixture' and status = 'active'
  ) then
    raise exception 'An old expired Stripe event replaced a newer active subscription';
  end if;

  if not public.qmaps_apply_stripe_billing_event(
    'evt_current_terminal', 'customer.subscription.deleted', listing_id, merchant_id,
    '{"plan":"premium"}'::jsonb, replacement || '{"status":"canceled","cancel_at_period_end":true}'::jsonb
  ) then
    raise exception 'The current terminal Stripe receipt was not recorded';
  end if;
  if not exists (
    select 1 from public.merchant_subscriptions where business_id = listing_id
      and provider_subscription_id = 'sub_replacement_fixture' and status = 'canceled' and cancel_at_period_end
  ) then
    raise exception 'A terminal event for the current subscription did not apply';
  end if;

  if not public.qmaps_apply_stripe_billing_event(
    'evt_new_incomplete', 'customer.subscription.created', listing_id, merchant_id, '{"plan":"premium"}'::jsonb,
    replacement || '{"status":"incomplete","raw_stripe_status":"incomplete","provider_subscription_id":"sub_incomplete_fixture"}'::jsonb
  ) then
    raise exception 'The genuine incomplete replacement receipt was not recorded';
  end if;
  if not exists (
    select 1 from public.merchant_subscriptions where business_id = listing_id
      and provider_subscription_id = 'sub_incomplete_fixture' and status = 'incomplete'
  ) then
    raise exception 'Genuine incomplete Stripe state must still apply';
  end if;
  if not public.qmaps_apply_stripe_billing_event(
    'evt_legacy_incomplete', 'customer.subscription.created', listing_id, merchant_id, '{"plan":"premium"}'::jsonb,
    replacement || '{"status":"incomplete","provider_subscription_id":"sub_legacy_fixture"}'::jsonb
  ) then
    raise exception 'The legacy incomplete payload receipt was not recorded';
  end if;
  if not exists (
    select 1 from public.merchant_subscriptions where business_id = listing_id
      and provider_subscription_id = 'sub_legacy_fixture' and status = 'incomplete'
  ) then
    raise exception 'Legacy payloads without raw Stripe status must remain compatible';
  end if;
end;
$$;
reset role;

set local role service_role;
do $$
declare
  listing uuid := current_setting('qmaps.billing_test_listing_id')::uuid;
  merchant uuid := current_setting('qmaps.billing_test_merchant_id')::uuid;
  fixture jsonb := '{"plan":"pro","provider_customer_id":"cus_snapshot_fixture","current_period_end":"2027-01-01T00:00:00Z"}';
  terminal text;
  before_terminal text;
  terminal_status text;
  previous_snapshot jsonb;
  terminal_snapshot jsonb;
  replacement_snapshot jsonb;
  delayed_delivery text;
  paused_snapshot jsonb := fixture || '{"provider_subscription_id":"sub_pause_fixture","status":"canceled","raw_stripe_status":"paused"}';
begin
  foreach terminal in array array['canceled', 'incomplete_expired']
  loop
    -- Model the already-read snapshot arriving after the provider's terminal event.
    before_terminal := case when terminal = 'canceled' then 'active' else 'incomplete' end;
    terminal_status := case when terminal = 'canceled' then 'canceled' else 'incomplete' end;
    previous_snapshot := fixture || jsonb_build_object('provider_subscription_id', 'sub_snapshot_' || terminal,
      'status', before_terminal, 'raw_stripe_status', before_terminal);
    terminal_snapshot := previous_snapshot || jsonb_build_object('status', terminal_status,
      'raw_stripe_status', terminal, 'current_period_end', '2027-02-01T00:00:00Z');
    if not public.qmaps_apply_stripe_billing_event('evt_seen_before_' || terminal,
      'customer.subscription.created', listing, merchant, '{}', previous_snapshot) then
      raise exception 'Expected the original Stripe receipt';
    end if;
    if not public.qmaps_apply_stripe_billing_event('evt_terminal_' || terminal,
      'customer.subscription.updated', listing, merchant, '{}', terminal_snapshot) then
      raise exception 'Expected the terminal Stripe receipt';
    end if;
    foreach delayed_delivery in array array['current_contract', 'legacy_contract']
    loop
      if not public.qmaps_apply_stripe_billing_event('evt_delayed_' || terminal || '_' || delayed_delivery,
        'customer.subscription.updated', listing, merchant, '{}',
        case when delayed_delivery = 'legacy_contract' then previous_snapshot - 'raw_stripe_status' else previous_snapshot end) then
        raise exception 'Expected the delayed receipt without changing the confirmed subscription';
      end if;
      if not exists (select 1 from public.merchant_subscriptions where business_id = listing
        and provider_subscription_id = 'sub_snapshot_' || terminal and status = terminal_status
        and current_period_end = '2027-02-01T00:00:00Z'::timestamptz) then
        raise exception 'Delayed same-subscription delivery overwrote confirmed % (% contract)', terminal, delayed_delivery;
      end if;
    end loop;
    if (select count(*) from public.merchant_billing_events
      where provider = 'stripe'
        and provider_event_id in ('evt_delayed_' || terminal || '_current_contract',
                                  'evt_delayed_' || terminal || '_legacy_contract')) <> 2 then
      raise exception 'Expected one receipt per delayed event';
    end if;
    if not exists (select 1 from public.merchant_subscriptions where business_id = listing
      and stripe_terminal_status = terminal) then
      raise exception 'The verified terminal Stripe status was not retained';
    end if;

    replacement_snapshot := fixture || jsonb_build_object('provider_subscription_id', 'sub_replacement_' || terminal,
      'plan', 'premium', 'status', 'active', 'raw_stripe_status', 'active', 'current_period_end', '2027-03-01T00:00:00Z');
    if not public.qmaps_apply_stripe_billing_event('evt_replacement_' || terminal,
      'checkout.session.completed', listing, merchant, '{}', replacement_snapshot) then
      raise exception 'Expected the replacement Checkout after %', terminal;
    end if;
    if not public.qmaps_apply_stripe_billing_event('evt_after_replacement_' || terminal,
      'customer.subscription.updated', listing, merchant, '{}', previous_snapshot) then
      raise exception 'Expected the first receipt for the delayed delivery after %', terminal;
    end if;
    if public.qmaps_apply_stripe_billing_event('evt_after_replacement_' || terminal,
      'customer.subscription.updated', listing, merchant, '{}', previous_snapshot) then
      raise exception 'A replay must retain just one receipt after %', terminal;
    end if;
    if not exists (select 1 from public.merchant_subscriptions where business_id = listing
      and provider_subscription_id = 'sub_replacement_' || terminal and status = 'active' and plan = 'premium'
      and current_period_end = '2027-03-01T00:00:00Z'::timestamptz) then
      raise exception 'A delayed Stripe snapshot after % overwrote its active replacement', terminal;
    end if;
    if (select count(*) from public.merchant_billing_events
      where provider = 'stripe' and provider_event_id = 'evt_after_replacement_' || terminal) <> 1 then
      raise exception 'A delayed delivery after replacement lost its exact receipt';
    end if;
  end loop;

  if not public.qmaps_apply_stripe_billing_event('evt_pause_fixture_start', 'checkout.session.completed',
    listing, merchant, '{}', paused_snapshot || '{"status":"active","raw_stripe_status":"active"}') then
    raise exception 'Expected the replacement receipt';
  end if;
  if not public.qmaps_apply_stripe_billing_event('evt_pause_fixture', 'customer.subscription.updated',
    listing, merchant, '{}', paused_snapshot) then
    raise exception 'Expected the pause receipt';
  end if;
  if not exists (select 1 from public.merchant_subscriptions where business_id = listing
    and provider_subscription_id = 'sub_pause_fixture' and status = 'canceled' and stripe_terminal_status is null) then
    raise exception 'A reversible Stripe pause was not stored correctly';
  end if;
  if not public.qmaps_apply_stripe_billing_event('evt_pause_fixture_resume', 'customer.subscription.updated',
    listing, merchant, '{}', (paused_snapshot - 'raw_stripe_status') || '{"status":"active"}') then
    raise exception 'Expected the legacy-compatible resumption receipt';
  end if;
  if not exists (select 1 from public.merchant_subscriptions where business_id = listing
    and provider_subscription_id = 'sub_pause_fixture' and status = 'active' and stripe_terminal_status is null) then
    raise exception 'A new subscription or pause resumption was incorrectly blocked';
  end if;
end;
$$;
reset role;

do $$
begin
  if has_table_privilege('anon', 'qmaps_billing_private.replaced_terminal_stripe_subscriptions', 'select')
    or has_table_privilege('authenticated', 'qmaps_billing_private.replaced_terminal_stripe_subscriptions', 'select,insert') then
    raise exception 'A browser role can access the private terminal Stripe history';
  end if;
end;
$$;

set local role service_role;
do $$
begin
  if not public.qmaps_apply_stripe_billing_event(
    'evt_second_checkout_handoff', 'checkout.session.completed',
    current_setting('qmaps.billing_test_second_listing_id')::uuid,
    current_setting('qmaps.billing_test_second_merchant_id')::uuid,
    '{"plan":"starter","raw_type":"checkout.session.completed"}'::jsonb,
    '{"plan":"starter","status":"active","provider_customer_id":"cus_second_fixture",
      "provider_subscription_id":"sub_second_fixture"}'::jsonb
  ) then
    raise exception 'Second merchant Checkout fixture did not record its receipt and subscription';
  end if;
end;
$$;
reset role;

set local role authenticated;
do $$
declare
  first_listing uuid := current_setting('qmaps.billing_test_listing_id')::uuid;
  second_listing uuid := current_setting('qmaps.billing_test_second_listing_id')::uuid;
  first_merchant uuid := current_setting('qmaps.billing_test_merchant_id')::uuid;
  second_merchant uuid := current_setting('qmaps.billing_test_second_merchant_id')::uuid;
  scope record;
begin
  for scope in
    select * from (values
      (first_merchant, first_listing, 'evt_local_checkout_handoff', second_listing),
      (second_merchant, second_listing, 'evt_second_checkout_handoff', first_listing)
    ) as owners(merchant_id, own_listing, own_event, other_listing)
  loop
    perform set_config('qmaps.user_id', scope.merchant_id::text, true);
    if not exists (
      select from public.merchant_billing_events
      where business_id = scope.own_listing and user_id = scope.merchant_id
        and provider = 'stripe' and provider_event_id = scope.own_event
    ) or not exists (
      select from public.merchant_subscriptions
      where business_id = scope.own_listing and user_id = scope.merchant_id and provider = 'stripe'
    ) then
      raise exception 'Merchant could not read their own Stripe receipt and subscription';
    end if;
    if exists (select from public.merchant_billing_events where business_id = scope.other_listing)
      or exists (select from public.merchant_subscriptions where business_id = scope.other_listing)
    then
      raise exception 'Merchant could read the other listing’s billing data';
    end if;
  end loop;
end;
$$;
reset role;

-- A production Sandbox lane uses a private owned fixture and a separate RPC.
-- All fixtures, ownership changes and grants remain in this rollback-only test.
insert into public.businesses(name, city, address, owner_user_id, is_active)
  values ('Fiche privée de recette Stripe Sandbox', 'Laval', 'Adresse de recette Sandbox', :'merchant_id', false)
  returning id as sandbox_listing_id \gset
insert into public.businesses(name, city, address, owner_user_id, is_active)
  values ('Fiche publique exclue de Stripe Sandbox', 'Laval', 'Adresse publique de recette', :'merchant_id', true)
  returning id as sandbox_public_listing_id \gset
select set_config('qmaps.billing_sandbox_listing_id', :'sandbox_listing_id', true);
select set_config('qmaps.billing_sandbox_public_listing_id', :'sandbox_public_listing_id', true);

do $$
begin
  if has_function_privilege('anon', 'public.qmaps_apply_stripe_sandbox_billing_event(text,text,uuid,uuid,jsonb,jsonb)', 'execute')
    or has_function_privilege('authenticated', 'public.qmaps_apply_stripe_sandbox_billing_event(text,text,uuid,uuid,jsonb,jsonb)', 'execute')
    or not has_function_privilege('service_role', 'public.qmaps_apply_stripe_sandbox_billing_event(text,text,uuid,uuid,jsonb,jsonb)', 'execute') then
    raise exception 'Sandbox billing execution is not restricted to the service role';
  end if;
end;
$$;
set local role authenticated;
select set_config('qmaps.user_id', :'admin_id', true);
do $$
begin
  perform public.qmaps_apply_stripe_sandbox_billing_event(
    'evt_sandbox_untrusted', 'invoice.paid', current_setting('qmaps.billing_sandbox_listing_id')::uuid,
    current_setting('qmaps.billing_test_merchant_id')::uuid, '{}'
  );
  raise exception 'An authenticated admin called the Sandbox billing RPC';
exception when insufficient_privilege then null;
end;
$$;
reset role;
set local role service_role;
do $$
declare
  listing uuid := current_setting('qmaps.billing_sandbox_listing_id')::uuid;
  merchant uuid := current_setting('qmaps.billing_test_merchant_id')::uuid;
  snapshot jsonb := '{"plan":"pro","status":"active","provider_customer_id":"cus_private_sandbox_fixture",
    "provider_subscription_id":"sub_private_sandbox_fixture","current_period_end":"2027-01-01T00:00:00Z",
    "cancel_at_period_end":false}';
begin
  if not public.qmaps_apply_stripe_sandbox_billing_event(
    'evt_sandbox_checkout', 'checkout.session.completed', listing, merchant, '{"sandbox":true}', snapshot
  ) then
    raise exception 'Private Sandbox Checkout did not record its receipt and subscription';
  end if;
  if public.qmaps_apply_stripe_sandbox_billing_event(
    'evt_sandbox_checkout', 'customer.subscription.deleted', listing, merchant, '{}',
    snapshot || '{"status":"canceled","raw_stripe_status":"canceled"}'
  ) then
    raise exception 'Private Sandbox duplicate was processed again';
  end if;
  if not exists (select 1 from public.merchant_subscriptions where business_id = listing
    and user_id = merchant and plan = 'pro' and status = 'active' and provider = 'stripe'
    and provider_customer_id = 'cus_private_sandbox_fixture'
    and provider_subscription_id = 'sub_private_sandbox_fixture'
    and current_period_end = '2027-01-01T00:00:00Z'::timestamptz and not cancel_at_period_end) then
    raise exception 'Sandbox duplicate changed the subscription';
  end if;
  begin
    perform public.qmaps_apply_stripe_sandbox_billing_event(
      'evt_sandbox_invalid', 'customer.subscription.updated', listing, merchant, '{}', '{}');
    raise exception 'Invalid Sandbox subscription did not fail';
  exception when not_null_violation then null;
  end;
  if exists (select 1 from public.merchant_billing_events where provider_event_id = 'evt_sandbox_invalid') then
    raise exception 'Failed Sandbox subscription left a success receipt';
  end if;
end;
$$;
reset role;
-- The service may inspect receipt IDs for deduplication, not private receipt
-- contents. Inspect the complete persisted receipt with the fixture operator.
do $$
begin
  if (select count(*) from public.merchant_billing_events where provider = 'stripe'
    and provider_event_id = 'evt_sandbox_checkout'
    and business_id = current_setting('qmaps.billing_sandbox_listing_id')::uuid
    and user_id = current_setting('qmaps.billing_test_merchant_id')::uuid
    and event_type = 'checkout.session.completed' and metadata = '{"sandbox":true}'::jsonb) <> 1 then
    raise exception 'Sandbox duplicate changed the original receipt';
  end if;
end;
$$;
select set_config('qmaps.billing_sandbox_saved_subscription',
  (select to_jsonb(s)::text from public.merchant_subscriptions s where s.business_id = :'sandbox_listing_id'), true);

set local role service_role;
do $$
declare
  listing uuid := current_setting('qmaps.billing_sandbox_listing_id')::uuid;
  public_listing uuid := current_setting('qmaps.billing_sandbox_public_listing_id')::uuid;
  merchant uuid := current_setting('qmaps.billing_test_merchant_id')::uuid;
  other_merchant uuid := current_setting('qmaps.billing_test_second_merchant_id')::uuid;
  rejected record;
begin
  for rejected in select * from (values
    ('public', public_listing, merchant),
    ('missing', gen_random_uuid(), merchant),
    ('wrong_owner', listing, other_merchant),
    ('null_owner', listing, null::uuid)
  ) as cases(label, business_id, user_id)
  loop
    begin
      perform public.qmaps_apply_stripe_sandbox_billing_event(
        'evt_sandbox_denied_' || rejected.label, 'invoice.paid', rejected.business_id, rejected.user_id, '{}');
      raise exception 'Sandbox accepted the % fixture', rejected.label;
    exception when insufficient_privilege then null;
    end;
  end loop;
end;
$$;
reset role;

-- A callback can arrive after Edge read the owner. Neither the former owner
-- nor the new owner may reuse a subscription whose billing owner differs.
update public.businesses set owner_user_id = :'second_merchant_id' where id = :'sandbox_listing_id';
set local role service_role;
do $$
declare
  listing uuid := current_setting('qmaps.billing_sandbox_listing_id')::uuid;
  previous_owner uuid := current_setting('qmaps.billing_test_merchant_id')::uuid;
  new_owner uuid := current_setting('qmaps.billing_test_second_merchant_id')::uuid;
  rejected record;
begin
  for rejected in select * from (values
    ('evt_sandbox_denied_previous_owner', previous_owner),
    ('evt_sandbox_denied_billing_owner', new_owner),
    ('evt_sandbox_checkout', previous_owner)
  ) as cases(event_id, user_id)
  loop
    begin
      perform public.qmaps_apply_stripe_sandbox_billing_event(
        rejected.event_id, 'customer.subscription.updated', listing, rejected.user_id, '{}',
        '{"plan":"premium","status":"active","provider_subscription_id":"sub_wrong_sandbox_fixture"}');
      raise exception 'Sandbox accepted a transferred fixture or its old receipt';
    exception when insufficient_privilege then null;
    end;
  end loop;
end;
$$;
reset role;

-- Publication also invalidates the lane before duplicate/receipt-only logic.
update public.businesses set owner_user_id = :'merchant_id', is_active = true where id = :'sandbox_listing_id';
set local role service_role;
do $$
declare event_id text;
begin
  foreach event_id in array array['evt_sandbox_denied_published', 'evt_sandbox_checkout']
  loop
    begin
      perform public.qmaps_apply_stripe_sandbox_billing_event(
        event_id, 'invoice.paid', current_setting('qmaps.billing_sandbox_listing_id')::uuid,
        current_setting('qmaps.billing_test_merchant_id')::uuid, '{}');
      raise exception 'Sandbox accepted the published fixture or its old receipt';
    exception when insufficient_privilege then null;
    end;
  end loop;
end;
$$;
reset role;
do $$
begin
  if exists (select 1 from public.merchant_billing_events
    where provider_event_id like 'evt_sandbox_denied_%' or provider_event_id = 'evt_sandbox_untrusted')
    or exists (select 1 from public.merchant_subscriptions
      where business_id = current_setting('qmaps.billing_sandbox_public_listing_id')::uuid)
    or (select count(*) from public.merchant_billing_events
      where business_id = current_setting('qmaps.billing_sandbox_listing_id')::uuid) <> 1
    or (select to_jsonb(s) from public.merchant_subscriptions s
      where s.business_id = current_setting('qmaps.billing_sandbox_listing_id')::uuid)
      is distinct from current_setting('qmaps.billing_sandbox_saved_subscription')::jsonb then
    raise exception 'Rejected Sandbox scope changed receipts or the existing subscription';
  end if;
end;
$$;
\echo QMAPS production Sandbox requires a private current owner and preserves receipt atomicity and isolation
rollback;
