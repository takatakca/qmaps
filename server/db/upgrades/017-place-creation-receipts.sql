\set ON_ERROR_STOP on
begin;
create table if not exists qmaps_private.place_creation_requests (
  user_id uuid not null references auth.users(id) on delete cascade,
  request_id uuid not null,
  place_id uuid references public.businesses(id) on delete set null,
  payload_hash text not null check (payload_hash ~ '^[0-9a-f]{64}$'),
  name text not null,
  city text not null,
  primary key (user_id, request_id)
);
create index if not exists qmaps_place_creation_requests_place on qmaps_private.place_creation_requests(place_id);
revoke all on qmaps_private.place_creation_requests from public,anon,authenticated;
grant select,insert on qmaps_private.place_creation_requests to qmaps_gateway;

-- Only these private receipts are erased by their explicit auth.users FK.
-- Keep the closure review guard for the underlying business and other records.
create or replace function public.qmaps_finish_closure(case_id uuid)
returns text language plpgsql security definer set search_path='' as $$
declare
  item public.account_deletion_requests%rowtype;
  ref record;
  linked boolean;
begin
  if public.has_role(auth.uid(),'admin') is not true then raise insufficient_privilege; end if;
  select * into item from public.account_deletion_requests where id=case_id for update;
  if not found then return 'missing'; end if;
  if item.status='completed' then return 'completed'; end if;
  if item.status<>'processing' then return 'not_processing'; end if;
  if item.user_id=auth.uid() or public.has_role(item.user_id,'admin') then return 'protected'; end if;
  perform 1 from auth.users where id=item.user_id for update;
  if not found or not exists(select 1 from qmaps_private.accounts where user_id=item.user_id) then
    return 'missing_account';
  end if;
  -- Check both declared foreign keys and UUID columns used by earlier schemas without a foreign key.
  for ref in
    select n.nspname, t.relname, a.attname
    from pg_catalog.pg_class t join pg_catalog.pg_namespace n on n.oid=t.relnamespace
    join pg_catalog.pg_attribute a on a.attrelid=t.oid
    where n.nspname in ('public','qmaps_private','storage') and t.relkind in ('r','p')
      and a.attnum>0 and not a.attisdropped and a.atttypid='uuid'::regtype
      and (n.nspname,t.relname,a.attname) not in (
        ('public','profiles','id'),('public','user_roles','user_id'),('public','bookmarks','user_id'),
        ('qmaps_private','place_creation_requests','user_id'),
        ('public','guest_requests','user_id'),('qmaps_private','accounts','user_id'),('qmaps_private','sessions','user_id'),
        ('public','account_deletion_requests','user_id'),('public','account_deletion_requests','processed_by'),
        ('public','account_deletion_request_events','actor_user_id'))
  loop
    execute format('select exists(select 1 from %I.%I where %I=$1)',ref.nspname,ref.relname,ref.attname)
      into linked using item.user_id;
    if linked then return 'review_required'; end if;
  end loop;
  delete from auth.users where id=item.user_id;
  update public.account_deletion_requests set status='completed',processed_at=now(),processed_by=auth.uid() where id=case_id;
  insert into public.account_deletion_request_events(request_id,actor_user_id,event_type,previous_status,new_status)
    values(case_id,auth.uid(),'status_changed','processing','completed');
  return 'completed';
end;
$$;
commit;
