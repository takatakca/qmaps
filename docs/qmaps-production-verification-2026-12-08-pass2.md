# Vérification QMAPS — 8 décembre 2026, 2e passe (finalisation indépendante)

Session Claude. Fronts qui ne dépendent pas d'un accès de Matt. Horodatages UTC.
Aucun secret : noms et identifiants publics seulement.

## Contexte

L'API sert `8e6ffa9`, le web `d93e478a` (passe précédente). Cette passe
n'exécute aucun déploiement de production : elle livre du code vérifié en CI et
sur une pile PostgreSQL/API jetable locale, et l'outillage opérateur prêt à
exécuter quand les accès seront fournis.

## 1. Parité Classic zéro Supabase — section « contact » portée

Première section des neuf modales Classic (EditBasicInfoModal : téléphone,
site web) portée du client Supabase vers l'API indépendante, sur une fiche
déjà attribuée à une identité QMAPS.

- Migration gardée `023-owner-place-contact.sql` : verrou de ligne, comparaison
  exacte de la version attendue, préservation verbatim d'une valeur héritée
  resoumise inchangée (même hors limites actuelles), `SECURITY DEFINER`,
  `search_path=''`, `EXECUTE` limité à `authenticated`. Mêmes frontières que
  008/010/016/020 ; aucun droit général d'UPDATE, aucune attribution modifiée.
- Route `GET/PUT /v1/places/:id/contact` : contrat distinct du profil
  nom/description (intact pour les anciens clients), reçu exact, garde de
  contexte de compte, `normalizeBusinessWebsite` (port exact de
  `src/lib/businessWebsite.ts`).
- `OwnedPlaceContact.tsx` monté dans l'onglet marchand, reprenant brouillon,
  conflit 409, reçu vérifié, relecture après réponse ambiguë et garde de
  session. La projection publique de l'annuaire expose déjà phone/website.
- Tests : `owned-place-contact-live.mjs` (propriétaire/autre compte/invité,
  conflit, héritage verbatim, effacement, projection publique) câblé dans
  `authenticated-routing-live.mjs` ; `ownedPlaceContact.test.tsx` (5 cas).

**Vérifié localement sur une pile PostgreSQL/PostGIS + API jetable** (image
`postgis/postgis:17-3.5`, `compose.qmaps.yaml`) :
- migration 023 appliquée par `apply-upgrades.sh` (registre à 23 entrées, le
  validateur de cadrage transactionnel l'accepte) ;
- parcours contact de bout en bout : écriture gardée, 409 sur version périmée,
  404 pour autre compte, préservation d'un téléphone hérité hors limites,
  effacement, projection annuaire publique conforme.

Sections restantes (adresse, catégories, horaires, horaires spéciaux, histoire,
commodités, attributs) : à porter sur le même modèle, non commencées.

## 2. Registre des migrations et sauvegarde/restauration

- `backup-restore-evidence.sql` + `backup-restore-roundtrip.mjs` : après
  restauration, le registre est comparé aux fichiers numérotés exacts du dépôt
  (`migrationRows`, `migrationFingerprint`), en plus des parcours synthétiques.
- `verify-backup.sh` : **échoue** si le registre restauré diffère du registre
  source ; signale en diff informatif un écart avec les migrations livrées dans
  l'image. (Un défaut de ciblage de base — requête source sur `postgres` au
  lieu de `qmaps` — a été trouvé et corrigé pendant la vérification locale.)
- `scripts/audit-migrations-registry.mjs` : audit **lecture seule**
  (`default_transaction_read_only=on`) d'une base réelle (production via
  `--container`, ou pile jetable), rapport JSON `missing`/`unknown`/`ok`.
  Câblé dans la CI « QMAPS independent PostgreSQL and API ».
- Runbook `docs/registre-migrations-et-sauvegarde.md` : audit, dump **sans
  purge** (conformément à l'instruction du 7 décembre), restauration de
  contrôle, application du reliquat, puis preuve.

**Vérifié localement** : `backup.sh` → `verify-backup.sh` affiche
`registry_rows 23` et `registry_matches_shipped_upgrades true` ; l'audit rend
`{ missing: [], unknown: [], ok: true }` ; l'empreinte du registre de la base
(`9c7a6d4e…`, 23 fichiers) est identique à celle des fichiers du dépôt.

## 3. Préparation distribution native

`docs/app-store-readiness.md` est à jour (run natif #62, archive iOS non signée
de la PR #300, exigences Play/Amazon/Apple, gate de signature). La PR #300,
fusionnée dans cette session, a fait passer le run natif (Android + iOS) sur le
code courant. Tout le reste de ce front — clé de signature du titulaire,
installation physique, soumissions et acceptations — relève strictement de Matt.

## Reste côté Matt (noté une fois)

- Accès QA (secrets `QMAPS_QA_*`) pour les lectures propriétaire/admin
  positives en production.
- Clés Stripe côté serveur + recette Checkout/webhook authentique.
- Clé de signature de distribution du titulaire et soumissions boutiques.
- Accès opérateur Coolify pour exécuter l'audit du registre réel, la
  sauvegarde sans purge et l'application du reliquat éventuel.
