\set ON_ERROR_STOP on
begin;

create function public.qmaps_read_owned_menu_draft_content(target_place uuid,target_item uuid)
returns table(account uuid,"placeId" uuid,"itemId" uuid,name text,description text,category text,
              "priceCents" integer,currency text,"isAvailable" boolean,revision text)
language sql stable security definer set search_path='' as $$
  select b.owner_user_id,b.id,m.id,m.name,m.description,m.category,m.price_cents,m.currency,m.is_available,
    to_char(m.updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
  from public.businesses b
  join qmaps_private.accounts a on a.user_id=b.owner_user_id
  join auth.users u on u.id=a.user_id and u.deleted_at is null
  join public.business_menu_items m on m.business_id=b.id and m.id=target_item
  where b.id=target_place and b.owner_user_id=auth.uid() and b.is_active
    and b.status in ('open','temporarily_closed','seasonal') and not public.qmaps_is_demo_place(b.id,b.name)
    and m.is_available is false and m.currency='CAD';
$$;

create function public.qmaps_set_owned_menu_draft_content(
  target_place uuid,target_item uuid,expected_revision text,item_name text,item_description text,item_category text,
  item_price integer,confirmed boolean
)
returns table(account uuid,"placeId" uuid,"itemId" uuid,name text,description text,category text,
              "priceCents" integer,currency text,"isAvailable" boolean,revision text)
language plpgsql security definer set search_path='' as $$
declare
  viewer uuid := auth.uid();
  prior public.business_menu_items%rowtype;
  prior_revision text;
  clean_name text := btrim(item_name);
  clean_description text := nullif(btrim(item_description),'');
  clean_category text := nullif(btrim(item_category),'');
begin
  if viewer is null then return; end if;
  perform 1 from auth.users u join qmaps_private.accounts a on a.user_id=u.id
    where u.id=viewer and u.deleted_at is null for key share of u;
  if not found then return; end if;

  -- Use the same listing/item lock order as publication (044), so neither
  -- transfer nor publication can change the scope during an edit.
  perform 1 from public.businesses b where b.id=target_place and b.owner_user_id=viewer and b.is_active
    and b.status in ('open','temporarily_closed','seasonal') and not public.qmaps_is_demo_place(b.id,b.name)
    for no key update;
  if not found then return; end if;
  lock table public.business_menu_items in row exclusive mode;
  select m.* into prior from public.business_menu_items m where m.business_id=target_place and m.id=target_item
    for no key update;
  if not found or prior.currency<>'CAD' then return; end if;

  if confirmed is not true or expected_revision is null or length(expected_revision)<>27
    or expected_revision !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{6}Z$'
    or clean_name is null or char_length(clean_name)>160 or clean_name !~ '[^[:space:]]'
    or clean_name ~ '[[:cntrl:]]'
    or (clean_description is not null and (char_length(clean_description)>1500
      or clean_description !~ '[^[:space:]]' or translate(clean_description,chr(9)||chr(10)||chr(13),'') ~ '[[:cntrl:]]'))
    or (clean_category is not null and (char_length(clean_category)>120
      or clean_category !~ '[^[:space:]]' or clean_category ~ '[[:cntrl:]]'))
    or item_price<0 then raise check_violation; end if;

  prior_revision := to_char(prior.updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"');
  if prior_revision is distinct from expected_revision then
    raise exception using errcode='P4090',message='Menu draft content changed';
  end if;
  if prior.is_available is distinct from false then return; end if;
  if (prior.name,prior.description,prior.category,prior.price_cents) is distinct from
    (clean_name,clean_description,clean_category,item_price) then
    update public.business_menu_items m set name=clean_name,description=clean_description,
      category=clean_category,price_cents=item_price
      where m.id=target_item and m.business_id=target_place and m.is_available is false and m.currency='CAD'
      returning m.* into prior;
    if not found then return; end if;
  end if;
  return query select viewer,prior.business_id,prior.id,prior.name,prior.description,prior.category,prior.price_cents,
    prior.currency,prior.is_available,to_char(prior.updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"');
end;
$$;

revoke all on function public.qmaps_read_owned_menu_draft_content(uuid,uuid),
  public.qmaps_set_owned_menu_draft_content(uuid,uuid,text,text,text,text,integer,boolean) from public,anon,qmaps_gateway;
grant execute on function public.qmaps_read_owned_menu_draft_content(uuid,uuid),
  public.qmaps_set_owned_menu_draft_content(uuid,uuid,text,text,text,text,integer,boolean) to authenticated;
commit;
