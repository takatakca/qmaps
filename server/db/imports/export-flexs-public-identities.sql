-- Authorized operator export of the exact guest catalogue identity set.
-- No staged data, names, contact details, or private receipt fields.
\set ON_ERROR_STOP on
begin isolation level repeatable read read only;
set local role anon;
select set_config('qmaps.user_id', '', true) as guest_viewer
\gset
copy (
  select b.id,
    b.attributes #>> '{qmaps_directory_import,source}' as source,
    b.attributes #>> '{qmaps_directory_import,external_id}' as source_ref
  from public.businesses b
  join (values
    ('rbq','CC-BY-4.0'), ('mtl_food','CC-BY-4.0'), ('mtl_shops','CC-BY-4.0'),
    ('opc','CC-BY-4.0'), ('sit','CC-BY-4.0'), ('shb','CC0-1.0'), ('osm','ODbL-1.0')
  ) as licensed(source, licence) on
    b.attributes #>> '{qmaps_directory_import,source}' = licensed.source
    and b.attributes #>> '{qmaps_directory_import,licence}' = licensed.licence
  where b.is_active and b.status in ('open','temporarily_closed','seasonal')
    and public.qmaps_can_see_publisher(b.owner_user_id)
    and nullif(b.attributes #>> '{qmaps_directory_import,external_id}', '') is not null
  order by b.id
) to stdout with (format csv, header true);
commit;
