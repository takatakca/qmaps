\set ON_ERROR_STOP on
begin;

-- The receipt is reopened from the reviewer's own bounded history, without
-- exposing claimant contact, reason, or a private listing's identity.
create index if not exists qmaps_claim_decisions_by_reviewer
  on public.business_claim_requests (reviewed_by, reviewed_at desc, id desc)
  where status in ('approved','rejected') and reviewed_at is not null
    and resolution_reason is distinct from 'superseded';

create or replace function public.qmaps_recent_place_claim_decisions()
returns table(id uuid, "placeId" uuid, "placeName" text, status text, "reviewedAt" timestamptz)
language plpgsql stable security definer set search_path='' as $function$
declare viewer uuid := auth.uid();
begin
  if viewer is null or public.has_role(viewer,'admin') is not true then
    raise insufficient_privilege;
  end if;

  return query
    select recent.id, listing.id, listing.name, recent.status, recent.reviewed_at
    from (
      select r.id,r.business_id,r.status,r.reviewed_at
      from public.business_claim_requests r
      where r.reviewed_by=viewer and r.status in ('approved','rejected')
        and r.reviewed_at is not null and pg_catalog.isfinite(r.reviewed_at)
        and r.resolution_reason is distinct from 'superseded'
      order by r.reviewed_at desc,r.id desc limit 25
    ) recent
    left join lateral (
      select b.id, nullif(pg_catalog.left(pg_catalog.btrim(pg_catalog.regexp_replace(
        b.name,'[[:space:][:cntrl:]]+',' ','g')),512),'') as name
      from public.businesses b
      where b.id=recent.business_id and b.is_active and b.status in ('open','temporarily_closed','seasonal')
        and public.qmaps_can_see_publisher(b.owner_user_id)
        and not public.qmaps_is_demo_place(b.id,b.name)
    ) listing on listing.name is not null
    order by recent.reviewed_at desc,recent.id desc;
end;
$function$;

revoke all on function public.qmaps_recent_place_claim_decisions() from public,anon,qmaps_gateway;
grant execute on function public.qmaps_recent_place_claim_decisions() to authenticated;
commit;
