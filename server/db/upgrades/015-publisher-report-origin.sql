\set ON_ERROR_STOP on
begin;

-- A publisher report records the listing where it was filed, not the scope of
-- a later moderation decision. Keep the historical UUID even if the listing is
-- removed. Do not infer an origin for existing reports or grant column access.
alter table public.reports add column if not exists source_business_id uuid;

create or replace function public.qmaps_report_listing(place_id uuid, subject text, complaint text)
returns boolean language plpgsql security definer set search_path='' as $$
declare owner_id uuid; target uuid; viewer uuid:=auth.uid();
begin
 if viewer is null then raise insufficient_privilege; end if;
 if subject not in ('user','business') or complaint is null or length(trim(complaint)) not between 3 and 1000 then raise invalid_parameter_value; end if;
 select owner_user_id into owner_id from public.businesses where id=place_id and is_active;
 if not found or owner_id=viewer or (subject='user' and owner_id is null) then return false; end if;
 target:=case when subject='user' then owner_id else place_id end;
 perform pg_advisory_xact_lock(hashtextextended(viewer::text||target::text,0));
 if not exists(select 1 from public.reports where reporter_user_id=viewer and target_type=subject and target_id=target and status in ('open','reviewing')) then
  insert into public.reports(reporter_user_id,target_type,target_id,reason,details,source_business_id)
    values(viewer,subject,target,'other',trim(complaint),case when subject='user' then place_id else null end);
 end if;
 return true;
end;
$$;
revoke all on function public.qmaps_report_listing(uuid,text,text) from public;
grant execute on function public.qmaps_report_listing(uuid,text,text) to authenticated;

create or replace function public.qmaps_console_listing_reports()
returns table(id uuid,target_type text,target_id uuid,reason text,details text,created_at timestamptz,source_business_id uuid)
language plpgsql stable security definer set search_path='' as $$
declare reviewer uuid:=auth.uid();
begin
 if reviewer is null or public.has_role(reviewer,'admin') is not true then raise insufficient_privilege; end if;
 return query
   select r.id,r.target_type,r.target_id,r.reason,r.details,r.created_at,r.source_business_id
   from public.reports r
   where r.target_type in ('user','business') and r.status in ('open','reviewing')
   order by r.created_at,r.id;
end;
$$;
revoke all on function public.qmaps_console_listing_reports() from public,anon,qmaps_gateway;
grant execute on function public.qmaps_console_listing_reports() to authenticated;
commit;
