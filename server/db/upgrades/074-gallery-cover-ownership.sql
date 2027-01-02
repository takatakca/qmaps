\set ON_ERROR_STOP on
begin;

-- A cover is a choice by the current manager, not a property of the photo.
-- Invalidate the choice in the same transaction as a change of ownership.
-- Rejection, rollback and an update that keeps the same owner preserve it.
create function qmaps_private.clear_transferred_cover()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  delete from qmaps_private.gallery_covers where business_id = new.id;
  return null;
end;
$$;

-- Both API versions use INSERT ... ON CONFLICT DO UPDATE. Take the listing
-- lock before the upsert touches the cover row, in the same order as a
-- transfer. A writer that waited for a transfer must check the new owner
-- even if its outer INSERT ... SELECT saw the former one. Skipping the row
-- gives both versions their existing zero-row (403) response.
create function qmaps_private.check_cover_owner()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  perform 1 from public.businesses b
    join qmaps_private.media m on m.business_id = b.id and m.user_id = b.owner_user_id
    where b.id = new.business_id and b.is_active and m.id = new.photo_id
    for share of b;
  if not found then return null; end if;
  return new;
end;
$$;

revoke all on function qmaps_private.clear_transferred_cover(), qmaps_private.check_cover_owner()
  from public, anon, authenticated, qmaps_gateway;

create trigger qmaps_clear_transferred_cover
  after update of owner_user_id on public.businesses
  for each row when (old.owner_user_id is distinct from new.owner_user_id)
  execute function qmaps_private.clear_transferred_cover();

create trigger qmaps_check_cover_owner
  before insert or update on qmaps_private.gallery_covers
  for each row execute function qmaps_private.check_cover_owner();

-- Remove only invalid legacy associations. Keep inactive listings whose
-- cover still belongs to the owner. Neither photos nor reports are deleted.
delete from qmaps_private.gallery_covers c
where not exists (
  select 1 from public.businesses b
    join qmaps_private.media m on m.business_id = b.id and m.user_id = b.owner_user_id
    where b.id = c.business_id and m.id = c.photo_id
);

commit;
