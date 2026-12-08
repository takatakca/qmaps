# Vérification de production QMAPS — 8 décembre 2026

Session Claude (finalisation ordonnée par Matt). Tous les horodatages sont en UTC.
Aucun secret dans ce document : noms de comptes et identifiants publics seulement.

## 1. API publique de revendication/gestion — RÉSOLU, prouvé 48/48

`node scripts/verify-live-routing.mjs --directory-pages --api-sha 8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396 --claim-routes 1944a6d1-a00d-49b9-84b0-c480074e3f26 --subscription-route 1944a6d1-a00d-49b9-84b0-c480074e3f26`

- Exécuté de 19:15:02 à 19:15:03 UTC, **48 contrôles OK sur 48, code de sortie 0**.
- Santé, release, annuaire paginé, routes claim/profile/console/me/claims et
  billing/subscription vérifiés sur les quatre origines (qmaps.ca, www.qmaps.ca,
  qmaps.takatak.ca, api.qmaps.ca). Refus invité 401 JSON exact partout.
- API épinglée sur `8e6ffa9` avant et après les contrôles. Les quatre 404
  d'abonnement des 5–6 décembre ne sont plus observés. L'ancienne révision
  `90e04de` n'est plus servie.
- Le gate GitHub manuel (`qmaps-production-readonly.yml`, run 48139957997,
  scope client) a réussi son étape anonyme ; l'étape authentifiée a échoué car
  le coffre du dépôt ne contient pas `QMAPS_QA_CLIENT_HANDLE` (voir § 2).

## 2. Parcours connectés en production — parcours client prouvé

Exécuté par HTTP direct sur api.qmaps.ca de 19:17:51 à 19:18:40 UTC, comptes
jetables `qa-` (précédent établi au journal), écritures réversibles seulement.

| Étape | Résultat |
| --- | --- |
| POST /v1/accounts/register (`qa-claude-20261208`) | 201, jeton de session reçu |
| GET /v1/me | 200, rôles `["user"]` |
| GET /v1/me/bookmarks, /v1/me/directory-preferences | 200, listes vides |
| PUT préférence avec accountId erroné | 409 « Session modifiée » (garde prouvée) |
| GET /v1/console (compte ordinaire) | 403 « Accès propriétaire requis » |
| POST /v1/me/closure, confirmation DELETE | 200, demande `pending` enregistrée |
| POST /v1/accounts/logout puis GET /v1/me | 204 puis 401 « Session expirée » |
| POST register (`qa-claude-ecrit2-20261208`) | 201 |
| PUT préférence `view` fiche annuaire 0000126e-ecb9-4abd-8667-c7261fd03fa7 | **204 — écriture authentifiée positive en production** |
| GET /v1/me/directory-preferences | 200, préférence relue persistée (Montréal) |
| Fermeture demandée, logout, /v1/me | 200 / 204 / 401 |

Un PUT sur la fiche 1944a6d1 (hors annuaire visible) renvoie 404 : le filtre de
visibilité est effectif. Les trois comptes jetables de la passe (`qa-claude-20261208`,
`qa-claude-ecriture-20261208`, `qa-claude-ecrit2-20261208`) portent chacun une
demande de fermeture active ; aucune autre donnée créée. API inchangée sur
`8e6ffa9` après le parcours.

**Reste ouvert** : lectures propriétaire/commerçant et admin positives. Le coffre
GitHub n'a pas les secrets `QMAPS_QA_*` et aucun accès opérateur Coolify n'était
disponible dans cette session. Aucune attribution créée pour fabriquer une preuve.

## 3. Stripe Checkout + webhook — gardes prouvées, fournisseur non configuré

Sondes anonymes de 19:19:09 à 19:19:11 UTC sur `8e6ffa9` :

- GET checkout/portal : 405 « Méthode non autorisée » (routes présentes).
- POST checkout/portal anonymes : 401 « Connexion requise ».
- POST checkout via les trois proxys navigateur sans Origin : 403 « Origine non autorisée ».
- POST /v1/billing/stripe/webhook : **503 `provider_not_configured`** — les clés
  Stripe ne sont pas configurées sur la ressource API de production.

Le connecteur Stripe de la session répond toujours non autorisé ; la demande de
reconnexion a été représentée à Matt. Sans clés fournisseur côté Coolify et sans
compte propriétaire, aucun Checkout réel ni webhook signé par Stripe ne peut être
prouvé. Le socle code/CI (PR #297) reste la preuve la plus avancée.

## 4. CI des PR #299 et #300 — relancée et fonctionnelle

Les `startup_failure` à zéro job du 7 décembre (erreur interne GitHub) ne se
reproduisent plus. Un commit vide a été poussé sur chaque branche :

- PR #299 (`taktak/qmaps-node-billing-journey-20261207`), nouveau head `bdcca5e` :
  les quatre workflows démarrent avec de vrais jobs ; « Stripe Edge typecheck »
  déjà réussie au moment de la rédaction.
- PR #300 (`taktak/qmaps-ios-archive-export-20261207`), nouveau head `2fdc69a` :
  relance identique.

Fusion conditionnée aux quatre suites vertes sur le head exact.
