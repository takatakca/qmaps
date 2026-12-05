-- The production Sandbox adapter is separately allowlisted in trusted Edge
-- configuration. Recheck its private fixture and current owner in the same
-- transaction as the receipt, so a delayed webhook cannot cross a transfer
-- or publish test billing onto a live listing. Normal billing is unchanged.
create function public.qmaps_apply_stripe_sandbox_billing_event(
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
