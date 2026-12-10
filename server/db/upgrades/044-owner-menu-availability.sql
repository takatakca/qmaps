\set ON_ERROR_STOP on
begin;

-- Standalone owners receive a separate, bounded projection. Leave the public
-- menu, Classic policies and direct table privileges unchanged.
create function public.qmaps_list_owned_menu(target_place uuid,after_order integer,after_item uuid)
returns table(account uuid,"placeId" uuid,items jsonb,"nextSortOrder" integer,"nextItemId" uuid)
language sql stable security definer set search_path='' as $$
  with owned as (
    select b.id,b.owner_user_id from public.businesses b
      join qmaps_private.accounts a on a.user_id=b.owner_user_id
      join auth.users u on u.id=a.user_id and u.deleted_at is null
    where b.id=target_place and b.owner_user_id=auth.uid() and b.is_active
      and b.status in ('open','temporarily_closed','seasonal')
      and not public.qmaps_is_demo_place(b.id,b.name)
  ), page as materialized (
    select m.id,m.name,m.description,m.category,m.price_cents,m.currency,m.is_available,m.sort_order,m.updated_at,
      row_number() over (order by m.sort_order,m.id) as ordinal
    from public.business_menu_items m join owned b on m.business_id=b.id
    where (after_order is null and after_item is null) or (m.sort_order,m.id) > (after_order,after_item)
    order by m.sort_order,m.id limit 51
  ), last_sent as (
    select p.sort_order,p.id from page p where p.ordinal=50 and exists(select 1 from page where ordinal=51)
  )
  select b.owner_user_id,b.id,coalesce((select jsonb_agg(jsonb_build_object(
    'itemId',m.id,
    'name',case when char_length(m.name) <= 160 and m.name ~ '[^[:space:]]' and m.name !~ '[[:cntrl:]]' then m.name end,
    'description',case when char_length(m.description) <= 1500 and m.description ~ '[^[:space:]]'
      and translate(m.description,chr(9)||chr(10)||chr(13),'') !~ '[[:cntrl:]]' then m.description end,
    'category',case when char_length(m.category) <= 120 and m.category ~ '[^[:space:]]'
      and m.category !~ '[[:cntrl:]]' then m.category end,
    'priceCents',case when m.price_cents >= 0 and char_length(m.currency)=3 and m.currency ~ '^[A-Za-z]{3}$' then m.price_cents end,
    'currency',case when m.price_cents >= 0 and char_length(m.currency)=3 and m.currency ~ '^[A-Za-z]{3}$' then m.currency end,
    'isAvailable',m.is_available,
    'revision',to_char(m.updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
  ) order by m.sort_order,m.id) from page m where m.ordinal<=50),'[]'::jsonb),
    tail.sort_order,tail.id from owned b left join last_sent tail on true;
$$;

create function public.qmaps_read_owned_menu_availability(target_place uuid,target_item uuid)
returns table(account uuid,"placeId" uuid,"itemId" uuid,"isAvailable" boolean,revision text)
language sql stable security definer set search_path='' as $$
  select b.owner_user_id,b.id,m.id,m.is_available,to_char(m.updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
  from public.businesses b
  join qmaps_private.accounts a on a.user_id=b.owner_user_id
  join auth.users u on u.id=a.user_id and u.deleted_at is null
  join public.business_menu_items m on m.business_id=b.id and m.id=target_item
  where b.id=target_place and b.owner_user_id=auth.uid() and b.is_active
    and b.status in ('open','temporarily_closed','seasonal')
    and not public.qmaps_is_demo_place(b.id,b.name);
$$;

create function public.qmaps_set_owned_menu_availability(
  target_place uuid,target_item uuid,expected_available boolean,expected_revision text,
  next_available boolean,confirmed boolean,required_terms text
)
returns table(account uuid,"placeId" uuid,"itemId" uuid,"isAvailable" boolean,revision text)
language plpgsql security definer set search_path='' as $$
declare
  viewer uuid := auth.uid(); prior public.business_menu_items%rowtype; prior_revision text; accepted_terms text;
begin
  if viewer is null then return; end if;
  perform 1 from auth.users u join qmaps_private.accounts a on a.user_id=u.id
    where u.id=viewer and u.deleted_at is null for key share of u;
  if not found then return; end if;

  -- Serialize with withdrawal, moderation and transfer before looking at any item.
  perform 1 from public.businesses b where b.id=target_place and b.owner_user_id=viewer and b.is_active
    and b.status in ('open','temporarily_closed','seasonal') and not public.qmaps_is_demo_place(b.id,b.name)
    for no key update;
  if not found then return; end if;
  lock table public.business_menu_items in row exclusive mode;
  select m.* into prior from public.business_menu_items m where m.business_id=target_place and m.id=target_item
    for no key update;
  if not found then return; end if;
  if confirmed is not true or expected_available is null or expected_revision is null or next_available is null then
    raise check_violation;
  end if;
  prior_revision := to_char(prior.updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"');
  if (prior.is_available,prior_revision) is distinct from (expected_available,expected_revision) then
    raise exception using errcode='P4090',message='Menu availability changed';
  end if;
  if next_available then
    -- Follow the same place→account lock order as publisher moderation; the
    -- terms value is supplied by the API release, never by the application user.
    select a.publication_terms into accepted_terms from qmaps_private.accounts a where a.user_id=viewer for share;
    if not found or accepted_terms='suspended' then
      raise exception using errcode='P4031',message='Publication suspended';
    end if;
    if required_terms is null or accepted_terms is distinct from required_terms then
      raise exception using errcode='P4032',message='Publication terms required';
    end if;
    if char_length(prior.name)>160 or prior.name !~ '[^[:space:]]' or prior.name ~ '[[:cntrl:]]' then
      raise exception using errcode='P4001',message='Item name cannot be published';
    end if;
  end if;
  if next_available is distinct from prior.is_available then
    update public.business_menu_items m set is_available=next_available
      where m.id=target_item and m.business_id=target_place returning m.* into prior;
  end if;
  return query select viewer,target_place,target_item,prior.is_available,
    to_char(prior.updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"');
end;
$$;

revoke all on function public.qmaps_list_owned_menu(uuid,integer,uuid),public.qmaps_read_owned_menu_availability(uuid,uuid),
  public.qmaps_set_owned_menu_availability(uuid,uuid,boolean,text,boolean,boolean,text) from public,anon,qmaps_gateway;
grant execute on function public.qmaps_list_owned_menu(uuid,integer,uuid),public.qmaps_read_owned_menu_availability(uuid,uuid),
  public.qmaps_set_owned_menu_availability(uuid,uuid,boolean,text,boolean,boolean,text) to authenticated;
commit;
