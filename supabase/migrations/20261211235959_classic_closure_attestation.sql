-- Additive Classic guard. No historical rows are rewritten.
create schema if not exists qmaps_closure_private;
revoke all on schema qmaps_closure_private from public, anon, authenticated, service_role;
create table qmaps_closure_private.erasure_attestations (
  request_id uuid primary key references public.account_deletion_requests(id),
  user_id uuid not null,
  attested_at timestamptz not null default clock_timestamp(),
  evidence_ref text not null check (length(btrim(evidence_ref)) > 0)
);
revoke all on qmaps_closure_private.erasure_attestations from public, anon, authenticated, service_role;

create function qmaps_closure_private.guard_completion()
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
create trigger trg_guard_classic_closure_completion
before insert or update on public.account_deletion_requests
for each row execute function qmaps_closure_private.guard_completion();

-- Privileged operator records evidence only after independently verifying all
-- required erasure steps. Auth absence alone is not evidence of full erasure.
create function qmaps_closure_private.attest_erasure(p_request uuid, p_evidence_ref text)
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
