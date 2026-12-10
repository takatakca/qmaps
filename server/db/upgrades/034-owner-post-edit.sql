\set ON_ERROR_STOP on
begin;

-- The #334 status receipt stays available after withdrawal. A content
-- receipt is separate and only describes an exact, still-published post.
create function public.qmaps_read_owned_post_content(target_place uuid, target_post uuid)
returns table(id uuid, "placeId" uuid, title text, body text)
language sql stable security definer set search_path='' as $$
  select c.id, c.business_id, c.title, c.body
  from public.business_content c
  join public.businesses b on b.id=c.business_id
  join qmaps_private.accounts a on a.user_id=b.owner_user_id
  join auth.users u on u.id=a.user_id and u.deleted_at is null
  where b.id=target_place and b.is_active and b.owner_user_id=auth.uid()
    and c.id=target_post and c.kind='post' and c.is_published;
$$;

create function public.qmaps_edit_owned_post_content_guarded(
  target_place uuid, target_post uuid, next_title text, next_body text,
  expected_title text, expected_body text
)
returns table(id uuid, "placeId" uuid, title text, body text)
language plpgsql security definer set search_path='' as $$
declare
  viewer uuid := auth.uid();
  prior_title text;
  prior_body text;
begin
  if viewer is null or not exists (
    select 1 from qmaps_private.accounts a join auth.users u on u.id=a.user_id
    where u.id=viewer and u.deleted_at is null
  ) then return; end if;

  -- Share the withdrawal lock order. A transfer or deactivation that
  -- already holds the listing lock wins before the owner is checked.
  perform 1 from public.businesses b
    where b.id=target_place and b.is_active and b.owner_user_id=viewer for share;
  if not found then return; end if;

  select c.title, c.body into prior_title, prior_body from public.business_content c
    where c.id=target_post and c.business_id=target_place and c.kind='post' and c.is_published
    for no key update;
  if not found then return; end if;

  -- Compare the stored text verbatim, including whitespace in older posts.
  if prior_title collate pg_catalog."C" is distinct from expected_title
    or prior_body collate pg_catalog."C" is distinct from expected_body then
    raise exception using errcode='P4090', message='Post content changed';
  end if;
  if next_title is null or char_length(next_title) > 100 or btrim(next_title) = ''
    or next_body is null or char_length(next_body) > 2000 or btrim(next_body) = '' then
    raise exception using errcode='23514', message='Invalid post content';
  end if;

  return query
    update public.business_content c set title=next_title, body=next_body
    where c.id=target_post and c.business_id=target_place and c.kind='post' and c.is_published
    returning c.id, c.business_id, c.title, c.body;
end;
$$;

revoke all on function public.qmaps_read_owned_post_content(uuid,uuid),
  public.qmaps_edit_owned_post_content_guarded(uuid,uuid,text,text,text,text) from public,anon,qmaps_gateway;
grant execute on function public.qmaps_read_owned_post_content(uuid,uuid),
  public.qmaps_edit_owned_post_content_guarded(uuid,uuid,text,text,text,text) to authenticated;
commit;
