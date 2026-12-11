\set ON_ERROR_STOP on
begin;

-- Independent project-request routes run under the authenticated role and rely
-- on the existing RLS policies. Grant only the columns those routes read or
-- insert; do not broaden UPDATE/DELETE used by the Classic application.
-- A retained standalone volume may not include this optional Classic table.
-- Recording this migration without grants does not enable the API capability:
-- the runtime still requires the table, the existing RLS, and every grant.
-- The migration runner accepts a standalone function body; this helper is
-- temporary and is dropped in the same transaction as the grants/receipt.
create function pg_temp.qmaps_apply_project_request_grants()
returns void language plpgsql set search_path='' as $project_requests_grants$
begin
  if pg_catalog.to_regclass('public.project_requests') is not null then
    grant select (
      id,user_id,category_id,title,description,city,region,postal_code,
      latitude,longitude,budget_min,budget_max,urgency,preferred_contact_method,
      status,created_at,updated_at
    ) on public.project_requests to authenticated;

    grant insert (
      id,user_id,category_id,title,description,city,region,postal_code,
      latitude,longitude,budget_min,budget_max,urgency,preferred_contact_method
    ) on public.project_requests to authenticated;
  end if;
end;
$project_requests_grants$;

select pg_temp.qmaps_apply_project_request_grants();
drop function pg_temp.qmaps_apply_project_request_grants();

commit;
