\set ON_ERROR_STOP on
begin;

-- The owner can only describe the activity of an already-published place.
-- Neither this API nor these functions change publication or ownership.
create function public.qmaps_read_owned_operating_status(target_place uuid)
returns table(account uuid,"placeId" uuid,status text,"isOpen" boolean)
language sql stable security definer set search_path='' as $$
  select b.owner_user_id,b.id,b.status,b.is_open
  from public.businesses b
  join qmaps_private.accounts a on a.user_id=b.owner_user_id
  join auth.users u on u.id=a.user_id and u.deleted_at is null
  where b.id=target_place and b.owner_user_id=auth.uid() and b.is_active
    and b.status in ('open','temporarily_closed','seasonal')
    and not public.qmaps_is_demo_place(b.id,b.name);
$$;

create function public.qmaps_set_owned_operating_status(
  target_place uuid,expected_status text,expected_is_open boolean,next_status text,confirmed boolean
)
returns table(account uuid,"placeId" uuid,status text,"isOpen" boolean)
language plpgsql security definer set search_path='' as $$
declare
  viewer uuid := auth.uid(); previous_status text; previous_is_open boolean; next_is_open boolean;
begin
  if viewer is null then return; end if;
  perform 1 from auth.users u join qmaps_private.accounts a on a.user_id=u.id
    where u.id=viewer and u.deleted_at is null for key share of u;
  if not found then return; end if;

  -- Use the write lock up front to match the import-withdrawal lock order.
  -- A concurrent withdrawal, moderation, or transfer is rechecked on the row.
  lock table public.businesses in row exclusive mode;
  select b.status,b.is_open into previous_status,previous_is_open from public.businesses b
    where b.id=target_place and b.owner_user_id=viewer and b.is_active
      and b.status in ('open','temporarily_closed','seasonal')
      and not public.qmaps_is_demo_place(b.id,b.name)
    for no key update;
  if not found then return; end if;
  if confirmed is not true or expected_status is null or next_status is null
    or expected_status not in ('open','temporarily_closed','seasonal')
    or next_status not in ('open','temporarily_closed','seasonal') then raise check_violation; end if;
  if (previous_status,previous_is_open) is distinct from (expected_status,expected_is_open) then
    raise exception using errcode='P4090',message='Operating status changed';
  end if;

  -- Preserve the existing legacy flag mapping, not a statement about hours.
  next_is_open := next_status='open';
  if (previous_status,previous_is_open) is distinct from (next_status,next_is_open) then
    update public.businesses b set status=next_status,is_open=next_is_open
    where b.id=target_place returning b.status,b.is_open into previous_status,previous_is_open;
  end if;
  return query select viewer,target_place,previous_status,previous_is_open;
end;
$$;

revoke all on function public.qmaps_read_owned_operating_status(uuid),
  public.qmaps_set_owned_operating_status(uuid,text,boolean,text,boolean) from public,anon,qmaps_gateway;
grant execute on function public.qmaps_read_owned_operating_status(uuid),
  public.qmaps_set_owned_operating_status(uuid,text,boolean,text,boolean) to authenticated;
commit;
