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
rollback;
