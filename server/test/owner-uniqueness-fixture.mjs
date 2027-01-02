import { randomUUID } from "node:crypto";

// Model a restored index that allows only one listing per owner. Scope the
// index to the two fixture rows so unrelated merchants can have many listings.
export async function withOwnerUniquenessConflict(fixtureSql, target, recipient, exercise) {
  const sibling = randomUUID();
  const sql = statement => fixtureSql({ target, recipient, sibling }, statement);
  sql(`BEGIN;
    INSERT INTO public.businesses(id,name,city,address,owner_user_id,is_claimed)
      VALUES (:'sibling','Autre commerce du titulaire','Québec','Adresse de recette',:'recipient',true);
    CREATE UNIQUE INDEX qa_single_listing_owner ON public.businesses (owner_user_id)
      WHERE id IN (:'target', :'sibling');
    COMMIT;`);
  try {
    await exercise();
  } finally {
    sql(`DROP INDEX public.qa_single_listing_owner;
      DELETE FROM public.businesses WHERE id=:'sibling';`);
  }
}
