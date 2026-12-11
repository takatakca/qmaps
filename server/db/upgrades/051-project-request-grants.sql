\set ON_ERROR_STOP on
begin;

-- Independent project-request routes run under the authenticated role and rely
-- on the existing RLS policies. Grant only the columns those routes read or
-- insert; do not broaden UPDATE/DELETE used by the Classic application.
grant select (
  id,user_id,category_id,title,description,city,region,postal_code,
  latitude,longitude,budget_min,budget_max,urgency,preferred_contact_method,
  status,created_at,updated_at
) on public.project_requests to authenticated;

grant insert (
  id,user_id,category_id,title,description,city,region,postal_code,
  latitude,longitude,budget_min,budget_max,urgency,preferred_contact_method
) on public.project_requests to authenticated;

commit;
