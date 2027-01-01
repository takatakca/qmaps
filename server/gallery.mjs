import { ApiError, transaction } from "./accounts.mjs";

// The owner confirms a cover through the same gallery page as visitors.
// Only the cover change needs write access. Never classify an error raised
// after the INSERT as a change that was not attempted.
async function galleryAvailable(db, write = false) {
  const { rows: [access] } = await db.query(`
    SELECT NOT EXISTS (
      SELECT 1 FROM (VALUES
        ('public.businesses','SELECT',ARRAY['id','owner_user_id','is_active']),
        ('qmaps_private.media','SELECT',ARRAY['id','business_id','user_id','created_at']),
        ('qmaps_private.gallery_covers','SELECT',ARRAY['business_id','photo_id']),
        ('qmaps_private.gallery_covers','INSERT',ARRAY['business_id','photo_id']),
        ('qmaps_private.gallery_covers','UPDATE',ARRAY['photo_id'])
      ) AS required(relation_name,privilege_name,fields)
      CROSS JOIN LATERAL unnest(required.fields) AS needed(field)
      LEFT JOIN pg_catalog.pg_attribute a ON a.attrelid=to_regclass(required.relation_name)
        AND a.attname=needed.field AND a.attnum>0 AND NOT a.attisdropped
      WHERE ($1::boolean OR required.privilege_name='SELECT')
        AND has_column_privilege(a.attrelid,a.attnum,required.privilege_name) IS DISTINCT FROM true
    ) AS available`, [write]);
  return access.available;
}

export async function listPhotos(pool, business, viewer, offset) {
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1000000)
    throw new ApiError(400, "Position de galerie invalide");
  if (!await galleryAvailable(pool)) throw new ApiError(503, "Lecture de la galerie temporairement indisponible.");
  const { rows } = await pool.query(
    `SELECT m.id, m.created_at,
            coalesce(m.user_id=b.owner_user_id,false) AS merchant_photo,
            coalesce(m.user_id=$2::uuid,false) AS mine,
            coalesce(c.photo_id=m.id AND m.user_id=b.owner_user_id,false) AS cover
     FROM qmaps_private.media m
     JOIN public.businesses b ON b.id=m.business_id AND b.is_active
     LEFT JOIN qmaps_private.gallery_covers c ON c.business_id=b.id
     WHERE b.id=$1
     ORDER BY cover DESC,m.created_at DESC,m.id LIMIT 25 OFFSET $3`,
    [business, viewer, offset],
  );
  return {
    photos: rows.slice(0, 24),
    next: rows.length === 25 ? offset + 24 : null,
  };
}

export async function changePhoto(pool, photo, viewer, action) {
  if (!viewer) throw new ApiError(401, "Connexion requise");
  if (action === "delete") {
    const result = await pool.query(
      "DELETE FROM qmaps_private.media WHERE id=$1 AND user_id=$2",
      [photo, viewer],
    );
    if (!result.rowCount)
      throw new ApiError(404, "Photo personnelle introuvable");
  } else if (action === "cover") {
    return transaction(pool, async db => {
      if (!await galleryAvailable(db, true)) return false;
      const result = await db.query(
        `INSERT INTO qmaps_private.gallery_covers(business_id,photo_id)
         SELECT b.id,m.id FROM public.businesses b JOIN qmaps_private.media m ON m.business_id=b.id
         WHERE m.id=$1 AND b.is_active AND m.user_id=$2 AND b.owner_user_id=$2
         ON CONFLICT(business_id) DO UPDATE SET photo_id=excluded.photo_id
         RETURNING business_id`,
        [photo, viewer],
      );
      if (!result.rowCount) throw new ApiError(403, "Une photo de votre commerce est requise");
      // A transfer may have committed while the upsert waited on the
      // existing cover or on the listing's foreign key. Use a fresh snapshot.
      const owner = await db.query(
        "SELECT id FROM public.businesses WHERE id=$1 AND is_active AND owner_user_id=$2",
        [result.rows[0].business_id, viewer],
      );
      if (!owner.rowCount) throw new ApiError(403, "Une photo de votre commerce est requise");
      return true;
    });
  } else {
    const result = await pool.query(
      `WITH eligible AS (
        SELECT m.id FROM qmaps_private.media m JOIN public.businesses b ON b.id=m.business_id
        WHERE m.id=$1 AND b.is_active AND m.user_id<>$2
      ), report AS (
        INSERT INTO qmaps_private.gallery_reports(photo_id,reporter_id)
        SELECT id,$2 FROM eligible ON CONFLICT DO NOTHING
      ) SELECT id FROM eligible`,
      [photo, viewer],
    );
    if (!result.rowCount) throw new ApiError(404, "Photo introuvable");
  }
}
