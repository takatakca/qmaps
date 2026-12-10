\set ON_ERROR_STOP on
begin;

-- A bounded private history, not a broader SELECT grant on reviews or places.
create index qmaps_reviews_author_recent on public.reviews(user_id,created_at desc,id desc);

create function public.qmaps_own_review_history()
returns table("reviewId" uuid,"placeId" uuid,"placeName" text,status text,"createdAt" timestamptz,
  "updatedAt" timestamptz,rating smallint,body text,"bodyTruncated" boolean)
language plpgsql stable security definer set search_path='' as $function$
declare viewer uuid:=auth.uid();
begin
  if viewer is null or not exists (
    select 1 from qmaps_private.accounts a join auth.users u on u.id=a.user_id
    where a.user_id=viewer and u.deleted_at is null
  ) then raise insufficient_privilege; end if;

  return query
    select recent.id,b.id,b.name,
      case when recent.moderation_status='trusted' then 'visible' else recent.moderation_status end,
      recent.created_at,recent.updated_at,recent.rating,recent.body,recent.body_truncated
    from (
      select r.id,r.business_id,r.moderation_status,r.created_at,r.updated_at,r.rating,
        pg_catalog.left(r.body,4000) as body,
        coalesce(pg_catalog.char_length(r.body)>4000,false) as body_truncated
      from public.reviews r where r.user_id=viewer
        and pg_catalog.isfinite(r.created_at) and pg_catalog.isfinite(r.updated_at)
      order by r.created_at desc,r.id desc limit 26
    ) recent
    left join lateral (
      select p.id,nullif(pg_catalog.left(pg_catalog.btrim(pg_catalog.regexp_replace(
        p.name,'[[:space:][:cntrl:]]+',' ','g')),500),'') as name
      from public.businesses p where p.id=recent.business_id and p.is_active
        and p.status in ('open','temporarily_closed','seasonal')
        and not public.qmaps_is_demo_place(p.id,p.name) and public.qmaps_can_see_publisher(p.owner_user_id)
    ) b on b.name is not null
    order by recent.created_at desc,recent.id desc;
end;
$function$;

revoke all on function public.qmaps_own_review_history() from public,anon,qmaps_gateway;
grant execute on function public.qmaps_own_review_history() to authenticated;
commit;
