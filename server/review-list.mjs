const visible = `FROM public.reviews r JOIN public.businesses b ON b.id=r.business_id AND b.is_active
  WHERE r.business_id=$1 AND public.qmaps_can_see_publisher(r.user_id)
    AND r.moderation_status IN ('visible','trusted')`;

export async function listVisibleReviews(db, place, viewer) {
  const result = await db.query(`
    WITH recent AS (
      SELECT r.id,r.created_at,r.user_id ${visible}
      ORDER BY r.created_at DESC,r.id LIMIT 100
    ), candidates AS (
      SELECT id,created_at,user_id FROM recent
      UNION ALL
      SELECT r.id,r.created_at,r.user_id ${visible}
        AND r.user_id=$2::uuid AND NOT EXISTS (SELECT 1 FROM recent WHERE user_id=$2::uuid)
    ), page AS (
      SELECT id FROM candidates
      ORDER BY COALESCE(user_id=$2::uuid,false) DESC,created_at DESC,id LIMIT 100
    )
    SELECT r.id,r.rating,r.body,r.created_at,r.owner_reply,r.owner_replied_at,
           COALESCE(p.display_name,'Membre QMAPS') AS author,
           COALESCE(r.user_id=$2::uuid,false) AS mine
    FROM page JOIN public.reviews r ON r.id=page.id
    LEFT JOIN public.profiles p ON p.id=r.user_id
    ORDER BY r.created_at DESC,r.id`, [place, viewer]);
  return result.rows;
}

export function readOwnReview(db, place, viewer) {
  // Administrators can see hidden rows via RLS too. The explicit author
  // predicate narrows this endpoint to exactly one account's review.
  return db.query(`
    SELECT b.id AS "placeId", b.owner_user_id=$2::uuid AS "isOwner",
      CASE WHEN r.id IS NOT NULL THEN json_build_object(
      'id', r.id, 'user_id', r.user_id, 'body', r.body, 'rating', r.rating,
      'status', CASE WHEN r.moderation_status IN ('visible','trusted') THEN 'visible' ELSE r.moderation_status END
    ) END AS review
    FROM public.businesses b
    LEFT JOIN public.reviews r ON r.business_id=b.id AND r.user_id=$2
    WHERE b.id=$1 AND b.is_active AND public.qmaps_can_see_publisher(b.owner_user_id)`, [place, viewer]);
}
