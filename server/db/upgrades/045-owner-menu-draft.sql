\set ON_ERROR_STOP on
begin;

-- The receipt is an exact current item projection. It does not attribute
-- an earlier write to anyone and cannot be used to inspect another listing.
create function public.qmaps_read_owned_menu_draft(target_place uuid,target_request uuid)
returns table(account uuid,"placeId" uuid,"requestId" uuid,"itemId" uuid,name text,description text,
              category text,"priceCents" integer,currency text,"isAvailable" boolean)
language sql stable security definer set search_path='' as $$
  select a.user_id,b.id,m.id,m.id,m.name,m.description,m.category,m.price_cents,m.currency,m.is_available
  from public.businesses b
  join qmaps_private.accounts a on a.user_id=b.owner_user_id
  join auth.users u on u.id=a.user_id and u.deleted_at is null
  join public.business_menu_items m on m.business_id=b.id
  where b.id=target_place and b.owner_user_id=auth.uid() and b.is_active
    and b.status in ('open','temporarily_closed','seasonal') and not public.qmaps_is_demo_place(b.id,b.name)
    and m.id=target_request and not m.is_available and m.currency='CAD';
$$;

create function public.qmaps_create_owned_menu_draft(
  target_place uuid,target_request uuid,item_name text,item_description text,item_category text,item_price integer
)
returns table(account uuid,"placeId" uuid,"requestId" uuid,"itemId" uuid,name text,description text,
              category text,"priceCents" integer,currency text,"isAvailable" boolean)
language plpgsql security definer set search_path='' as $$
declare
  viewer uuid := auth.uid();
  drafted public.business_menu_items%rowtype;
  clean_name text := btrim(item_name);
  clean_description text := nullif(btrim(item_description),'');
  clean_category text := nullif(btrim(item_category),'');
begin
  if viewer is null or not exists (
    select 1 from qmaps_private.accounts a join auth.users u on u.id=a.user_id
    where u.id=viewer and u.deleted_at is null
  ) then return; end if;

  -- Match owner editing lock order. If a transfer or deactivation already
  -- owns this lock, re-evaluate the listing before inserting anything.
  perform 1 from public.businesses b
    where b.id=target_place and b.owner_user_id=viewer and b.is_active
      and b.status in ('open','temporarily_closed','seasonal')
      and not public.qmaps_is_demo_place(b.id,b.name)
    for share;
  if not found then return; end if;

  if target_request is null or target_request::text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    or clean_name is null or char_length(clean_name)>160 or clean_name !~ '[^[:space:]]'
    or clean_name ~ '[[:cntrl:]]'
    or (clean_description is not null and (char_length(clean_description)>1500
      or clean_description !~ '[^[:space:]]' or translate(clean_description,chr(9)||chr(10)||chr(13),'') ~ '[[:cntrl:]]'))
    or (clean_category is not null and (char_length(clean_category)>120
      or clean_category !~ '[^[:space:]]' or clean_category ~ '[[:cntrl:]]'))
    or item_price<0 then raise check_violation; end if;

  insert into public.business_menu_items as m (id,business_id,name,description,category,price_cents,currency,is_available)
  values(target_request,target_place,clean_name,clean_description,clean_category,item_price,'CAD',false)
  on conflict(id) do nothing returning m.* into drafted;
  if not found then raise exception using errcode='P4090',message='Menu draft reference already used'; end if;

  return query select viewer,drafted.business_id,drafted.id,drafted.id,drafted.name,drafted.description,
    drafted.category,drafted.price_cents,drafted.currency,drafted.is_available;
end;
$$;

revoke all on function public.qmaps_read_owned_menu_draft(uuid,uuid),
  public.qmaps_create_owned_menu_draft(uuid,uuid,text,text,text,integer) from public,anon,qmaps_gateway;
grant execute on function public.qmaps_read_owned_menu_draft(uuid,uuid),
  public.qmaps_create_owned_menu_draft(uuid,uuid,text,text,text,integer) to authenticated;
commit;
