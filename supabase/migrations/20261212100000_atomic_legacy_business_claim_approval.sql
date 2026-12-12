-- The listing, decision, merchant role and exact replay receipt commit together.
create schema qmaps_legacy_claim_private;
revoke all on schema qmaps_legacy_claim_private from public, anon, authenticated, service_role;

create table qmaps_legacy_claim_private.approval_receipts (
  claim_id uuid primary key references public.business_claims(id) on delete cascade,
  business_id uuid not null,
  applicant_user_id uuid not null,
  admin_user_id uuid not null,
  pending_updated_at timestamptz not null,
  approved_updated_at timestamptz not null
);
alter table qmaps_legacy_claim_private.approval_receipts enable row level security;

create function public.qmaps_approve_legacy_business_claim(
  p_claim_id uuid, p_business_id uuid, p_user_id uuid, p_expected_updated_at timestamptz
) returns jsonb
language plpgsql
-- The exact role row is not readable across accounts under Classic user_roles RLS.
security definer
set search_path = ''
set timezone = 'UTC'
as $$
declare
  actor uuid := auth.uid();
  claim_status text;
  claim_updated_at timestamptz;
  granted_user_id uuid;
  granted_role public.app_role;
  replay boolean;
begin
  -- Keep this admin authorization valid until the transaction commits.
  perform 1 from public.user_roles r
    where r.user_id = actor and r.role = 'admin'::public.app_role for key share;
  if not found then raise insufficient_privilege; end if;

  if p_claim_id is null or p_business_id is null or p_user_id is null
    or p_expected_updated_at is null then
    raise invalid_parameter_value;
  end if;
  if actor = p_user_id then
    raise insufficient_privilege using message = 'A different administrator must approve the legacy claim';
  end if;

  -- Lock the listing before the claim to serialize competing claims and owner changes.
  perform 1 from public.businesses b where b.id = p_business_id and b.is_active
    and ((b.owner_user_id is null and not b.is_claimed) or b.owner_user_id = p_user_id)
    for update;
  if not found then
    raise sqlstate 'PT409' using message = 'Legacy claim no longer eligible';
  end if;

  select c.status, c.updated_at into claim_status, claim_updated_at
    from public.business_claims c
    where c.id = p_claim_id and c.business_id = p_business_id and c.user_id = p_user_id
    for update;
  if not found or claim_status not in ('pending', 'approved') then
    raise sqlstate 'PT409' using message = 'Legacy claim no longer eligible';
  end if;

  replay := claim_status = 'approved';
  if replay then
    perform 1 from qmaps_legacy_claim_private.approval_receipts receipt
      where receipt.claim_id = p_claim_id and receipt.admin_user_id = actor
        and receipt.business_id = p_business_id and receipt.applicant_user_id = p_user_id
        and receipt.pending_updated_at = p_expected_updated_at
        and receipt.approved_updated_at = claim_updated_at;
    if not found then
      raise sqlstate 'PT409' using message = 'Legacy claim revision changed';
    end if;
  else
    if claim_updated_at <> p_expected_updated_at then
      raise sqlstate 'PT409' using message = 'Legacy claim revision changed';
    end if;

    -- A pending legacy dossier can already own the listing after an interrupted old approval.
    update public.businesses b set owner_user_id = p_user_id, is_claimed = true
      where b.id = p_business_id and (b.owner_user_id, b.is_claimed) is distinct from (p_user_id, true);

    update public.business_claims c set status = 'approved'
      where c.id = p_claim_id and c.business_id = p_business_id and c.user_id = p_user_id
        and c.status = 'pending' and c.updated_at = p_expected_updated_at
      returning c.updated_at into claim_updated_at;
    if not found then
      raise check_violation using message = 'Legacy claim decision was not recorded';
    end if;
  end if;

  perform 1 from public.user_roles r
    where r.user_id = p_user_id and r.role = 'merchant'::public.app_role for key share;
  if not found then
    if replay then
      raise sqlstate 'PT409' using message = 'Legacy claim merchant role changed';
    end if;
    insert into public.user_roles as r (user_id, role) values (p_user_id, 'merchant'::public.app_role)
      on conflict (user_id, role) do nothing
      returning r.user_id, r.role into granted_user_id, granted_role;
    if found and (granted_user_id, granted_role) is distinct from (p_user_id, 'merchant'::public.app_role) then
      raise check_violation using message = 'Legacy claim merchant role changed during approval';
    end if;
    perform 1 from public.user_roles r
      where r.user_id = p_user_id and r.role = 'merchant'::public.app_role for key share;
    if not found then
      raise check_violation using message = 'Legacy claim merchant role was not granted';
    end if;
  end if;

  perform 1 from public.business_claims c join public.businesses b on b.id = c.business_id
    where c.id = p_claim_id and c.business_id = p_business_id and c.user_id = p_user_id
      and c.status = 'approved' and c.updated_at = claim_updated_at
      and b.owner_user_id = p_user_id and b.is_active and b.is_claimed;
  if not found then
    if replay then
      raise sqlstate 'PT409' using message = 'Legacy claim no longer eligible';
    end if;
    raise check_violation using message = 'Legacy claim assignment or decision was not recorded';
  end if;

  if not replay then
    insert into qmaps_legacy_claim_private.approval_receipts
      (claim_id, business_id, applicant_user_id, admin_user_id, pending_updated_at, approved_updated_at)
      values (p_claim_id, p_business_id, p_user_id, actor, p_expected_updated_at, claim_updated_at);
    if not found then raise check_violation using message = 'Legacy claim receipt was not recorded'; end if;
  end if;

  return jsonb_build_object(
    'claim_id', p_claim_id, 'business_id', p_business_id, 'user_id', p_user_id,
    'status', 'approved', 'owner_user_id', p_user_id, 'is_claimed', true, 'merchant', true,
    'updated_at', claim_updated_at
  );
end;
$$;

revoke all on function public.qmaps_approve_legacy_business_claim(uuid, uuid, uuid, timestamptz)
  from public, anon, authenticated, service_role;
grant execute on function public.qmaps_approve_legacy_business_claim(uuid, uuid, uuid, timestamptz)
  to authenticated;
