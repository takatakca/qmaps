-- The Classic admin decision, ownership update, and history entry commit together.
create function public.qmaps_decide_owner_transfer(
  p_request uuid, p_decision text, p_note text default null
) returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  item public.business_owner_transfer_requests%rowtype;
begin
  if actor is null or public.has_role(actor, 'admin'::public.app_role) is not true then
    raise insufficient_privilege;
  end if;
  if p_decision is null or p_decision not in ('approved', 'rejected') or length(p_note) > 500 then
    raise invalid_parameter_value;
  end if;
  select t.* into item from public.business_owner_transfer_requests t where t.id = p_request for update;
  if not found or item.status <> 'pending' then return 'stale'; end if;

  if p_decision = 'approved' then
    update public.businesses b set owner_user_id = item.requested_owner_user_id, is_claimed = true
      where b.id = item.business_id and b.owner_user_id is not distinct from item.current_owner_user_id;
    if not found then return 'stale'; end if;
  end if;

  update public.business_owner_transfer_requests set status = p_decision,
    admin_note = nullif(btrim(p_note), ''), reviewed_by = actor, reviewed_at = now()
    where id = item.id;
  if not found then raise insufficient_privilege; end if;

  insert into public.admin_audit_logs(admin_user_id, action, target_type, target_id, metadata)
  values (actor, 'owner_transfer_' || p_decision, 'business_owner_transfer_request', item.id,
    jsonb_build_object('business_id', item.business_id, 'requested_owner_user_id', item.requested_owner_user_id,
      'previous_owner_user_id', item.current_owner_user_id));
  return p_decision;
end;
$$;

revoke all on function public.qmaps_decide_owner_transfer(uuid, text, text) from public, anon;
grant execute on function public.qmaps_decide_owner_transfer(uuid, text, text) to authenticated;
