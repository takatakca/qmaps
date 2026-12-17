\set ON_ERROR_STOP on
begin;
-- Standalone retained volumes do not run the Classic installer.
-- Additive Classic guard. No historical rows are rewritten.
create schema if not exists qmaps_closure_private;
revoke all on schema qmaps_closure_private from public, anon, authenticated, service_role;
create table if not exists qmaps_closure_private.erasure_attestations (
  request_id uuid primary key references public.account_deletion_requests(id),
  user_id uuid not null,
  attested_at timestamptz not null default clock_timestamp(),
  evidence_ref text not null check (length(btrim(evidence_ref)) > 0)
);
revoke all on qmaps_closure_private.erasure_attestations from public, anon, authenticated, service_role;

create or replace function qmaps_closure_private.guard_completion()
returns trigger language plpgsql security definer set search_path = pg_catalog as $$
begin
  if tg_op = 'UPDATE' then
    if new.id is distinct from old.id or new.user_id is distinct from old.user_id then
      raise exception 'Closure identity is immutable' using errcode = '23514';
    end if;
    if old.status = 'completed' then
      if new.status is distinct from old.status
         or new.processed_at is distinct from old.processed_at
         or new.processed_by is distinct from old.processed_by then
        raise exception 'Completed closure receipt is immutable' using errcode = '23514';
      end if;
      return new;
    end if;
  end if;
  if new.status = 'completed' then
    if tg_op = 'INSERT' then
      raise exception 'Cannot insert completed closure' using errcode = '23514';
    end if;
    if exists (select 1 from auth.users where id = new.user_id)
       or not exists (select 1 from qmaps_closure_private.erasure_attestations a
                      where a.request_id = new.id and a.user_id = new.user_id) then
      raise exception 'Privileged erasure attestation required' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function qmaps_closure_private.guard_completion() from public, anon, authenticated, service_role;
drop trigger if exists trg_guard_classic_closure_completion on public.account_deletion_requests;
create trigger trg_guard_classic_closure_completion
before insert or update on public.account_deletion_requests
for each row execute function qmaps_closure_private.guard_completion();

-- Privileged operator records evidence only after independently verifying all
-- required erasure steps. Auth absence alone is not evidence of full erasure.
create or replace function qmaps_closure_private.attest_erasure(p_request uuid, p_evidence_ref text)
returns void language plpgsql set search_path = pg_catalog as $$
declare subject uuid;
begin
  select user_id into strict subject from public.account_deletion_requests
    where id = p_request and status = 'processing' for update;
  if exists (select 1 from auth.users where id = subject) then
    raise exception 'Auth identity still exists' using errcode = '23514';
  end if;
  insert into qmaps_closure_private.erasure_attestations(request_id,user_id,evidence_ref)
    values(p_request,subject,p_evidence_ref);
end;
$$;
revoke all on function qmaps_closure_private.attest_erasure(uuid,text) from public, anon, authenticated, service_role;

-- Standalone transactional erasure receipt.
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
  perform qmaps_closure_private.attest_erasure(case_id,'standalone:qmaps_finish_closure');
  update public.account_deletion_requests set status='completed',processed_at=now(),processed_by=auth.uid() where id=case_id;
  insert into public.account_deletion_request_events(request_id,actor_user_id,event_type,previous_status,new_status)
    values(case_id,auth.uid(),'status_changed','processing','completed');
  return 'completed';
end;
$$;
commit;
