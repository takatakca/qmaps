\set ON_ERROR_STOP on
begin;

create or replace function public.qmaps_set_owned_storefront_action(
  target_place uuid,expected_action jsonb,next_title text,next_body text,next_link_url text,next_published boolean
)
returns table(account uuid,"placeId" uuid,action jsonb)
language plpgsql security definer set search_path='' as $$
declare viewer uuid := auth.uid(); prior public.business_content%rowtype; saved public.business_content%rowtype; baseline jsonb;
begin
  if viewer is null or not exists (
    select 1 from qmaps_private.accounts a join auth.users u on u.id=a.user_id
    where u.id=viewer and u.deleted_at is null
  ) then return; end if;

  -- Serialize writes even when there is not yet an action row, and make
  -- a simultaneous transfer/deactivation settle before checking the owner.
  perform 1 from public.businesses b
    where b.id=target_place and b.owner_user_id=viewer and b.is_active
      and b.status in ('open','temporarily_closed','seasonal')
      and not public.qmaps_is_demo_place(b.id,b.name)
    for no key update;
  if not found then return; end if;
  select c.* into prior from public.business_content c
    where c.business_id=target_place and c.kind='action' for no key update;
  if found then
    baseline := jsonb_build_object('id',prior.id,'title',prior.title,'body',prior.body,
      'linkUrl',prior.link_url,'published',prior.is_published);
  end if;
  if baseline is distinct from expected_action then
    raise exception using errcode='P4090',message='Storefront action changed';
  end if;
  -- An exact published action can be hidden with its original content. New
  -- content, including any republication, still goes through full validation.
  if not (
    prior.is_published is true and next_published is false
    and next_title collate pg_catalog."C" is not distinct from prior.title
    and next_body collate pg_catalog."C" is not distinct from prior.body
    and next_link_url collate pg_catalog."C" is not distinct from prior.link_url
  ) and (
    next_title is null or char_length(btrim(next_title)) not between 1 and 100 or char_length(next_title)>100
    or next_body is null or char_length(next_body)>2000 or next_published is null
    or next_link_url is null or char_length(next_link_url)>2048
    or next_link_url !~ '^https://[^/@?#[:space:][:cntrl:]]+([/?#][^[:space:][:cntrl:]]*)?$'
    or strpos(next_link_url,chr(92))>0
  ) then
    raise check_violation;
  end if;

  if prior.id is null then
    insert into public.business_content as c(business_id,kind,title,body,link_url,is_published)
    values(target_place,'action',next_title,next_body,next_link_url,next_published)
    on conflict(business_id) where kind='action' do nothing returning c.* into saved;
    if not found then raise exception using errcode='P4090',message='Storefront action changed'; end if;
  else
    update public.business_content c set title=next_title,body=next_body,link_url=next_link_url,is_published=next_published
    where c.id=prior.id and c.business_id=target_place and c.kind='action' returning c.* into saved;
  end if;
  return query select viewer,target_place,jsonb_build_object(
    'id',saved.id,'title',saved.title,'body',saved.body,'linkUrl',saved.link_url,'published',saved.is_published
  );
end;
$$;

commit;
