\set ON_ERROR_STOP on
begin;

-- Disposable SQL fixtures only. No role grants or BYPASSRLS are added here.
select gen_random_uuid() as owner_id, gen_random_uuid() as other_id \gset
insert into auth.users(id) values (:'owner_id'),(:'other_id');
insert into public.businesses(name,city,address,owner_user_id,is_active)
  values ('Recette Node facturation','Laval','Adresse de recette',:'owner_id',false)
  returning id as place_id \gset
insert into public.businesses(name,city,address,owner_user_id,is_active)
  values ('Recette Node Sandbox','Laval','Adresse de recette Sandbox',:'owner_id',false)
  returning id as sandbox_id \gset
select set_config('qmaps.node_billing_owner',:'owner_id',true);
select set_config('qmaps.node_billing_other',:'other_id',true);
select set_config('qmaps.node_billing_place',:'place_id',true);
select set_config('qmaps.node_billing_sandbox',:'sandbox_id',true);

do $$
declare signature text;
begin
  if pg_has_role('qmaps_gateway','service_role','MEMBER')
    or (select rolbypassrls or rolsuper from pg_roles where rolname='qmaps_gateway')
    or has_schema_privilege('qmaps_gateway','qmaps_billing_private','USAGE')
    or has_any_column_privilege('qmaps_gateway','public.merchant_subscriptions','SELECT')
    or has_table_privilege('qmaps_gateway','public.merchant_subscriptions','INSERT,UPDATE,DELETE')
    or has_any_column_privilege('qmaps_gateway','public.merchant_billing_events','SELECT')
    or has_table_privilege('qmaps_gateway','public.merchant_billing_events','INSERT,UPDATE,DELETE')
    or has_function_privilege('qmaps_gateway','public.qmaps_apply_stripe_billing_event(text,text,uuid,uuid,jsonb,jsonb)','EXECUTE') then
    raise exception 'The Node billing adapter has broad service/table privileges';
  end if;
  foreach signature in array array[
    'qmaps_private.billing_read_business(uuid,uuid)',
    'qmaps_private.billing_read_subscription(uuid,uuid)',
    'qmaps_private.billing_claim_checkout(uuid,uuid,text,text,text,text,jsonb,text,uuid,text,text)',
    'qmaps_private.billing_attach_checkout(uuid,uuid,uuid,text,text)',
    'qmaps_private.billing_stripe_receipt_exists(text)',
    'qmaps_private.billing_apply_stripe_event(text,text,uuid,uuid,jsonb,jsonb,boolean)'
  ] loop
    if not has_function_privilege('qmaps_gateway',signature,'EXECUTE')
      or has_function_privilege('anon',signature,'EXECUTE')
      or has_function_privilege('authenticated',signature,'EXECUTE') then
      raise exception 'Unexpected Node billing execution grants: %',signature;
    end if;
  end loop;
end;
$$;

set local role authenticated;
select set_config('qmaps.user_id',:'owner_id',true);
do $$
begin
  perform qmaps_private.billing_stripe_receipt_exists('evt_node_untrusted');
  raise exception 'An account role accessed the private Node billing adapter';
exception when insufficient_privilege then null;
end;
$$;
reset role;

set local role qmaps_gateway;
do $$
declare
  actor uuid := current_setting('qmaps.node_billing_owner')::uuid;
  other_actor uuid := current_setting('qmaps.node_billing_other')::uuid;
  place uuid := current_setting('qmaps.node_billing_place')::uuid;
  initial jsonb;
  attempt uuid;
  snapshot jsonb := '{"plan":"pro","status":"active","raw_stripe_status":"active", "provider_customer_id":"cus_node_fixture","provider_subscription_id":"sub_node_fixture","current_period_start":"2026-12-01T00:00:00Z","current_period_end":"2027-01-01T00:00:00Z","cancel_at_period_end":false}';
begin
  if qmaps_private.billing_read_business(actor,place)->>'owner_user_id' is distinct from actor::text
    or qmaps_private.billing_read_business(other_actor,place) is not null
    or qmaps_private.billing_read_business(actor,gen_random_uuid()) is not null
    or qmaps_private.billing_read_subscription(actor,place) is not null then
    raise exception 'Private billing context did not preserve ownership and empty state';
  end if;

  initial := qmaps_private.billing_claim_checkout(place,actor,'pro','price_node_fixture',
    'https://node-fixture.invalid',null,null,repeat('a',64));
  attempt := (initial->>'attempt_id')::uuid;
  if initial->>'outcome' is distinct from 'ready' or initial ? 'configuration_fingerprint'
    or (initial->>'expires_at')::bigint-(initial->>'retry_before')::bigint <> 35*60 then
    raise exception 'The Node adapter lost the immutable Checkout generation';
  end if;
  -- Give every mutation its own statement. STABLE readers use the calling
  -- statement's snapshot, and boolean expressions do not define effect order.
  if qmaps_private.billing_claim_checkout(place,actor,'starter','price_other_fixture',
    'https://node-fixture.invalid',null,null,repeat('a',64)) is distinct from initial then
    raise exception 'The Node adapter replaced the reserved Checkout generation';
  end if;
  if qmaps_private.billing_claim_checkout(place,other_actor,'pro','price_node_fixture',
    'https://node-fixture.invalid',null,null,repeat('a',64))->>'outcome' is distinct from 'owner_changed' then
    raise exception 'The Node adapter reserved Checkout for a foreign owner';
  end if;
  if qmaps_private.billing_attach_checkout(place,actor,attempt,'cs_node_fixture',repeat('a',64)) is distinct from true then
    raise exception 'The Node adapter failed to attach the owned Checkout session';
  end if;
  if qmaps_private.billing_attach_checkout(place,other_actor,attempt,'cs_node_fixture',repeat('a',64)) is distinct from false then
    raise exception 'The Node adapter attached a foreign owner';
  end if;
  if qmaps_private.billing_attach_checkout(place,actor,attempt,'cs_other_fixture',repeat('a',64)) is distinct from false then
    raise exception 'The Node adapter attached a replacement session';
  end if;

  if qmaps_private.billing_apply_stripe_event('evt_node_checkout','checkout.session.completed',
    place,actor,'{"plan":"pro","raw_type":"checkout.session.completed"}',snapshot,false) is distinct from true then
    raise exception 'The Node receipt transaction failed';
  end if;
  if qmaps_private.billing_stripe_receipt_exists('evt_node_checkout') is distinct from true then
    raise exception 'The Node receipt was not visible after its transaction';
  end if;
  if qmaps_private.billing_apply_stripe_event('evt_node_checkout','customer.subscription.deleted',
    place,actor,'{}',snapshot || '{"status":"canceled","raw_stripe_status":"canceled"}',false) is distinct from false then
    raise exception 'The Node receipt deduplication failed';
  end if;
  if qmaps_private.billing_read_subscription(actor,place) is distinct from jsonb_build_object(
    'user_id',actor,'provider','stripe','provider_customer_id','cus_node_fixture','provider_subscription_id','sub_node_fixture')
    or qmaps_private.billing_read_subscription(other_actor,place) is not null then
    raise exception 'The Node billing context crossed account boundaries';
  end if;
  begin
    perform qmaps_private.billing_apply_stripe_event('evt_node_retry','customer.subscription.updated',
      place,actor,'{}','{}',false);
    raise exception 'An invalid subscription became a successful Node receipt';
  exception when not_null_violation then null;
  end;
  if qmaps_private.billing_stripe_receipt_exists('evt_node_retry') is distinct from false then
    raise exception 'Failed subscription write left a Node success receipt';
  end if;
  if qmaps_private.billing_apply_stripe_event('evt_node_retry','customer.subscription.updated',
    place,actor,'{}',snapshot || '{"status":"canceled","raw_stripe_status":"canceled"}',false) is distinct from true then
    raise exception 'A valid Node retry was lost';
  end if;
  if qmaps_private.billing_apply_stripe_event('evt_node_delayed','customer.subscription.updated',
    place,actor,'{}',snapshot,false) is distinct from true then
    raise exception 'A delayed Node event was lost';
  end if;
  if qmaps_private.billing_apply_stripe_event('evt_node_invoice','invoice.paid',
    place,actor,'{"plan":"pro","amount_paid":4900,"currency":"cad"}',null,false) is distinct from true then
    raise exception 'A receipt-only Node invoice was lost';
  end if;
  begin
    perform qmaps_private.billing_apply_stripe_event('evt_node_unspecified','invoice.paid',place,actor,'{}',null,null);
    raise exception 'The Node adapter accepted an unspecified Sandbox mode';
  exception when invalid_parameter_value then null;
  end;
end;
$$;
reset role;

do $$
begin
  if (select count(*) from public.merchant_billing_events where provider_event_id='evt_node_checkout'
    and event_type='checkout.session.completed' and metadata='{"plan":"pro","raw_type":"checkout.session.completed"}'::jsonb) <> 1
    or not exists(select 1 from public.merchant_subscriptions
      where business_id=current_setting('qmaps.node_billing_place')::uuid
        and status='canceled' and stripe_terminal_status='canceled'
        and provider_subscription_id='sub_node_fixture')
    or exists(select 1 from public.merchant_billing_events where provider_event_id='evt_node_unspecified') then
    raise exception 'Node receipts changed on replay or restored a terminal subscription';
  end if;
end;
$$;

set local role qmaps_gateway;
do $$
declare
  actor uuid := current_setting('qmaps.node_billing_owner')::uuid;
  place uuid := current_setting('qmaps.node_billing_sandbox')::uuid;
  snapshot jsonb := '{"plan":"pro","status":"active","provider_customer_id":"cus_node_sandbox","provider_subscription_id":"sub_node_sandbox"}';
begin
  if qmaps_private.billing_apply_stripe_event('evt_node_sandbox','checkout.session.completed',
    place,actor,'{"qmaps_test_scope":"production-sandbox-v1"}',snapshot,true) is distinct from true then
    raise exception 'The Node Sandbox wrapper lost its atomic receipt';
  end if;
  if qmaps_private.billing_apply_stripe_event('evt_node_sandbox','invoice.paid',place,actor,'{}',null,true) is distinct from false then
    raise exception 'The Node Sandbox wrapper lost its receipt deduplication';
  end if;
end;
$$;
reset role;

-- After transfer, the backend may detect a prior billing owner, but the new
-- merchant cannot inherit their subscription, Checkout or scoped receipt.
update public.businesses set owner_user_id=:'other_id' where id=:'sandbox_id';
set local role qmaps_gateway;
do $$
declare
  previous_actor uuid := current_setting('qmaps.node_billing_owner')::uuid;
  current_actor uuid := current_setting('qmaps.node_billing_other')::uuid;
  place uuid := current_setting('qmaps.node_billing_sandbox')::uuid;
  actor uuid;
begin
  if qmaps_private.billing_read_business(previous_actor,place) is not null
    or qmaps_private.billing_read_subscription(previous_actor,place) is not null
    or qmaps_private.billing_read_subscription(current_actor,place)->>'user_id' is distinct from previous_actor::text then
    raise exception 'A transfer hid the billing-owner mismatch or exposed the former owner context';
  end if;
  foreach actor in array array[previous_actor,current_actor] loop
    begin
      perform qmaps_private.billing_apply_stripe_event('evt_node_sandbox','invoice.paid',place,actor,'{}',null,true);
      raise exception 'The Node Sandbox acknowledged a transferred fixture replay';
    exception when insufficient_privilege then null;
    end;
  end loop;
end;
$$;
reset role;
update public.businesses set owner_user_id=:'owner_id',is_active=true where id=:'sandbox_id';
set local role qmaps_gateway;
do $$
begin
  perform qmaps_private.billing_apply_stripe_event('evt_node_sandbox','invoice.paid',
    current_setting('qmaps.node_billing_sandbox')::uuid,current_setting('qmaps.node_billing_owner')::uuid,'{}',null,true);
  raise exception 'The Node Sandbox acknowledged a now-public fixture replay';
exception when insufficient_privilege then null;
end;
$$;
reset role;

-- Preserve a legacy cancellation until the exact Stripe subscription reports
-- its reversible pause. The owner read changes without changing billing context.
insert into public.businesses(name,city,address,owner_user_id,is_active)
  values ('Recette pause facturation','Laval','Adresse de recette',:'owner_id',false)
  returning id as paused_place_id \gset
insert into public.merchant_subscriptions(business_id,user_id,plan,status,provider,provider_customer_id,provider_subscription_id)
  values (:'paused_place_id',:'owner_id','pro','canceled','stripe','cus_node_pause','sub_node_pause');
select set_config('qmaps.node_billing_paused_place',:'paused_place_id',true);

set local role authenticated;
select set_config('qmaps.user_id',:'owner_id',true);
do $$
declare place uuid := current_setting('qmaps.node_billing_paused_place')::uuid;
begin
  if (select status from public.qmaps_read_owned_place_subscription(place)) is distinct from 'canceled' then
    raise exception 'An unmarked historical cancellation must remain readable as canceled';
  end if;
end;
$$;
reset role;

set local role qmaps_gateway;
do $$
declare
  actor uuid := current_setting('qmaps.node_billing_owner')::uuid;
  place uuid := current_setting('qmaps.node_billing_paused_place')::uuid;
  paused jsonb := '{"plan":"pro","status":"canceled","raw_stripe_status":"paused","provider_customer_id":"cus_node_pause","provider_subscription_id":"sub_node_pause"}';
begin
  if qmaps_private.billing_apply_stripe_event('evt_node_pause','customer.subscription.paused',place,actor,'{}',paused,false) is distinct from true then
    raise exception 'A verified pause must retain its receipt';
  end if;
  if qmaps_private.billing_read_subscription(actor,place) is distinct from jsonb_build_object(
      'user_id',actor,'provider','stripe','provider_customer_id','cus_node_pause','provider_subscription_id','sub_node_pause') then
    raise exception 'A verified pause must retain its exact private Checkout context';
  end if;
end;
$$;
reset role;

set local role authenticated;
do $$
declare place uuid := current_setting('qmaps.node_billing_paused_place')::uuid;
begin
  if (select status from public.qmaps_read_owned_place_subscription(place)) is distinct from 'paused' then
    raise exception 'The owner projection confuses a verified Stripe pause with cancellation';
  end if;
  perform set_config('qmaps.user_id',current_setting('qmaps.node_billing_other'),true);
  if exists (select 1 from public.qmaps_read_owned_place_subscription(place)) then
    raise exception 'A verified pause is visible to a different owner';
  end if;
end;
$$;
reset role;

set local role qmaps_gateway;
do $$
declare
  actor uuid := current_setting('qmaps.node_billing_owner')::uuid;
  place uuid := current_setting('qmaps.node_billing_paused_place')::uuid;
  legacy jsonb := '{"plan":"pro","status":"canceled","provider_customer_id":"cus_node_pause","provider_subscription_id":"sub_node_pause"}';
begin
  if qmaps_private.billing_apply_stripe_event('evt_node_pause_legacy_canceled','customer.subscription.updated',
    place,actor,'{}',legacy,false) is distinct from true then
    raise exception 'An ambiguous legacy update must retain its receipt';
  end if;
end;
$$;
reset role;

set local role authenticated;
select set_config('qmaps.user_id',:'owner_id',true);
do $$
declare place uuid := current_setting('qmaps.node_billing_paused_place')::uuid;
begin
  if (select status from public.qmaps_read_owned_place_subscription(place)) is distinct from 'paused' then
    raise exception 'An ambiguous legacy cancellation cleared a verified pause on the same Stripe subscription';
  end if;
end;
$$;
reset role;

set local role qmaps_gateway;
do $$
declare
  actor uuid := current_setting('qmaps.node_billing_owner')::uuid;
  place uuid := current_setting('qmaps.node_billing_paused_place')::uuid;
  resumed jsonb := '{"plan":"pro","status":"active","provider_customer_id":"cus_node_pause","provider_subscription_id":"sub_node_pause"}';
begin
  if qmaps_private.billing_apply_stripe_event('evt_node_pause_resume','customer.subscription.resumed',place,actor,'{}',resumed,false) is distinct from true then
    raise exception 'An existing delivery without raw status must still resume the subscription';
  end if;
  if qmaps_private.billing_apply_stripe_event('evt_node_pause_other','customer.subscription.paused',place,actor,'{}',
    resumed || '{"status":"canceled","raw_stripe_status":"paused","provider_subscription_id":"sub_node_old_pause"}',false) is distinct from true then
    raise exception 'A different subscription pause should still receive its receipt';
  end if;
end;
$$;
reset role;

set local role authenticated;
select set_config('qmaps.user_id',:'owner_id',true);
do $$
declare place uuid := current_setting('qmaps.node_billing_paused_place')::uuid;
begin
  if (select status from public.qmaps_read_owned_place_subscription(place)) is distinct from 'active' then
    raise exception 'Resuming or receiving a pause for a different Stripe subscription must leave the owner status active';
  end if;
  if has_column_privilege('authenticated','public.merchant_subscriptions','stripe_paused','SELECT')
    or has_column_privilege('anon','public.merchant_subscriptions','stripe_paused','SELECT') then
    raise exception 'A client role can read the verified pause marker directly';
  end if;
end;
$$;
reset role;

do $$
begin
  if not exists (select 1 from public.merchant_subscriptions
    where business_id=current_setting('qmaps.node_billing_paused_place')::uuid
      and provider_subscription_id='sub_node_pause' and status='active' and not stripe_paused) then
    raise exception 'An affirmative resume left the pause marker on the current subscription';
  end if;
end;
$$;

set local role qmaps_gateway;
do $$
declare
  actor uuid := current_setting('qmaps.node_billing_owner')::uuid;
  place uuid := current_setting('qmaps.node_billing_paused_place')::uuid;
  paused jsonb := '{"plan":"pro","status":"canceled","raw_stripe_status":"paused","provider_customer_id":"cus_node_pause","provider_subscription_id":"sub_node_pause"}';
begin
  if qmaps_private.billing_apply_stripe_event('evt_node_pause_again','customer.subscription.paused',
    place,actor,'{}',paused,false) is distinct from true then
    raise exception 'A new verified pause after resumption must retain its receipt';
  end if;
  if qmaps_private.billing_apply_stripe_event('evt_node_pause_verified_cancel','customer.subscription.deleted',
    place,actor,'{}',paused || '{"raw_stripe_status":"canceled"}',false) is distinct from true then
    raise exception 'An affirmative cancellation of the paused subscription must retain its receipt';
  end if;
end;
$$;
reset role;

do $$
begin
  if not exists (select 1 from public.merchant_subscriptions
    where business_id=current_setting('qmaps.node_billing_paused_place')::uuid
      and provider_subscription_id='sub_node_pause' and status='canceled' and stripe_terminal_status='canceled' and not stripe_paused) then
    raise exception 'A cancellation with verified Stripe status must clear the pause and retain the terminal marker';
  end if;
end;
$$;

\echo QMAPS Node billing: narrow gateway grants, owned context, immutable Checkout, atomic receipts and Sandbox isolation verified
\echo QMAPS owner billing: verified pause, ambiguous replay, resume and confirmed cancellation verified
rollback;
