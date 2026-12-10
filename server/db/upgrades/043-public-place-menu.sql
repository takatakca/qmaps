\set ON_ERROR_STOP on
begin;

-- Standalone roles may read this exact public projection only. Do not grant
-- table access: Classic's owner/admin policy includes unpublished items.
create function public.qmaps_public_place_menu(place_id uuid, presence_only boolean)
returns table("placeId" uuid, "menuAvailable" boolean, items jsonb)
language sql stable security definer set search_path='' as $function$
  with visible as (
    select b.id from public.businesses b
    where b.id=place_id and b.is_active
      and b.status in ('open','temporarily_closed','seasonal')
      and not public.qmaps_is_demo_place(b.id,b.name)
      and public.qmaps_can_see_publisher(b.owner_user_id)
  ), available as (
    select m.id, m.name, m.description, m.category, m.price_cents, m.currency, m.sort_order
    from public.business_menu_items m join visible b on m.business_id=b.id
    where m.is_available and char_length(m.name) <= 160 and m.name ~ '[^[:space:]]'
      and m.name !~ '[[:cntrl:]]'
    order by m.sort_order,m.id
    limit case when presence_only then 1 else 60 end
  )
  select b.id, exists (select 1 from available),
    case when presence_only then '[]'::jsonb else coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',m.id,'name',m.name,
        'description',case when char_length(m.description) <= 1500 and m.description ~ '[^[:space:]]'
          and translate(m.description,chr(9)||chr(10)||chr(13),'') !~ '[[:cntrl:]]' then m.description end,
        'category',case when char_length(m.category) <= 120 and m.category ~ '[^[:space:]]'
          and m.category !~ '[[:cntrl:]]' then m.category end,
        'price_cents',case when m.price_cents >= 0 and char_length(m.currency)=3 and m.currency ~ '^[A-Za-z]{3}$' then m.price_cents end,
        'currency',case when m.price_cents >= 0 and char_length(m.currency)=3 and m.currency ~ '^[A-Za-z]{3}$' then m.currency end
      ) order by m.sort_order,m.id) from available m
    ),'[]'::jsonb) end
  from visible b;
$function$;

revoke all on function public.qmaps_public_place_menu(uuid,boolean) from public;
grant execute on function public.qmaps_public_place_menu(uuid,boolean) to anon,authenticated;

commit;
