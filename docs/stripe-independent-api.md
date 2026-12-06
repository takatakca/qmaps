# Stripe — API QMAPS indépendante

Suivi : [issue #17](https://github.com/takatakca/qmaps/issues/17). Cette tranche porte le backend Checkout, portail et webhook vers Node/PostgreSQL. Elle ne bascule pas les écrans de facturation Classic, ne configure aucun compte Stripe et ne constitue pas une recette fournisseur en production. La recette authentique reste celle de la [préproduction isolée](preproduction-verification-stripe-sandbox.md).

## Une seule logique de paiement

Les trois points d’entrée Edge et l’API Node utilisent le même cœur JavaScript dans `supabase/functions/_shared/stripe-billing-core.mjs` et sa politique dans `stripe-billing-policy.mjs`. Ce cœur ne dépend ni de Deno, ni du SDK Supabase. L’adaptateur Edge fournit son authentification et son stockage existants; Node fournit une véritable session QMAPS et `pg`.

Le SDK Stripe Node reste fixé à `16.12.0`, avec le contrat API `2024-06-20` déjà utilisé par Edge. Le transport Node n’effectue pas de nouvelle tentative automatique. Les reprises Checkout restent pilotées par la réservation persistante, ses paramètres immuables et sa clé d’idempotence.

| Route Node | Contrat |
| --- | --- |
| `POST /v1/places/{id}/billing/checkout` | Session Bearer QMAPS, corps JSON tel que `{ "plan": "pro" }`; forfait `starter`, `pro` ou `premium` |
| `POST /v1/places/{id}/billing/portal` | Session Bearer QMAPS, corps JSON `{}` |
| Variantes `/v1/browser/places/{id}/billing/...` | Cookie `__Host-qmaps_session` uniquement, origine navigateur autorisée |
| `POST /v1/billing/stripe/webhook` | Corps brut et `Stripe-Signature`; aucune identité utilisateur ni variante navigateur |
| `GET /v1/places/{id}/billing/subscription` | Projection privée propriétaire déjà fournie par 021; aucun identifiant fournisseur exposé |

Les opérations utilisateur acceptent le contexte `?account={id}` de l’API existante et refusent un contexte différent de la session. Elles prennent la fiche dans le chemin, refusent une identité ou une autre référence dans le corps et vérifient le propriétaire avant toute opération fournisseur. Les réponses sont privées et non mises en cache. Une méthode autre que POST est refusée, avec `Allow: POST`.

Les URL de retour du cœur partagé restent celles de Classic : `/merchant/billing?checkout=success`, `/merchant/billing/plans?checkout=cancel` et `/merchant/billing` pour le portail. Les écrans Classic appellent encore leurs fonctions Edge. Avant d’activer un parcours navigateur indépendant, migrer ensemble son consommateur authentifié et ses retours; une réponse Node correcte ne prouve pas ce parcours complet. Les identités des deux systèmes ne doivent pas être supposées interchangeables.

Le corps utilisateur est limité à 32 Kio et le webhook à 256 Kio. Les octets du webhook sont transmis sans analyse ni réécriture JSON avant la vérification cryptographique. La signature précède l’accès au reçu. Cette contrainte suit la [documentation Stripe sur les signatures](https://docs.stripe.com/events/manage-webhook-endpoints#signature-errors); les reprises gardent les paramètres associés à la [clé d’idempotence](https://docs.stripe.com/api/idempotent_requests).

## Permissions et migration 022

`022-node-stripe-billing.sql` assure les prérequis historiques de facturation pour une installation neuve et une mise à niveau d’une base existante. Elle conserve les reçus, réservations, règles de remplacement d’abonnement et protections des états terminaux.

Le login `qmaps_gateway` conserve ses rôles actuels. Il reçoit seulement l’exécution de six fonctions privées : lectures du contexte propriétaire, réservation et attachement Checkout, existence d’un reçu et application atomique de l’événement. Aucun rôle `service_role`, droit `BYPASSRLS` ni accès direct nouveau aux tables de facturation ne lui est accordé. Les fonctions sont définies avec un `search_path` vide, des références qualifiées et des paramètres explicites; les rôles client ne peuvent pas les appeler.

La santé de l’API vérifie la présence et les droits d’exécution de ces fonctions, sans révéler le schéma. Le vérificateur des images inclut les deux modules communs copiés dans l’image Node; l’adaptateur Supabase n’est pas copié avec eux.

## Configuration de préproduction

Compose laisse toutes les valeurs Stripe vides par défaut. En l’absence de configuration, les opérations authentifiées renvoient une indisponibilité; aucun fournisseur n’est appelé. Le code ne permet pas de rediriger Stripe vers un faux fournisseur par une variable d’environnement.

| Variable | Configuration attendue après confirmation de l’environnement isolé |
| --- | --- |
| `QMAPS_BROWSER_ORIGINS` | Liste séparée par des virgules d’origines HTTPS exactes de cette installation, sans chemin. Elle remplace les trois origines publiques par défaut. Une liste explicite mal formée est refusée entièrement. |
| `QMAPS_ALLOWED_RETURN_ORIGINS` | Origine HTTPS de retour autorisée pour Checkout et le portail dans ce même environnement |
| `QMAPS_STRIPE_SANDBOX_ONLY` | `true` pour la préproduction Sandbox autorisée |
| `STRIPE_SECRET_KEY` | Clé serveur test du Sandbox QMAPS confirmé, déposée dans les secrets serveur |
| `STRIPE_WEBHOOK_SECRET` | Secret de la destination de ce même Sandbox, pointant vers la route webhook Node |
| `STRIPE_STARTER_PRICE_ID`, `STRIPE_PRO_PRICE_ID`, `STRIPE_PREMIUM_PRICE_ID` | Trois tarifs récurrents actifs et distincts de ce Sandbox |

Les réglages historiques `QMAPS_STRIPE_PRODUCTION_SANDBOX` et `QMAPS_STRIPE_PRODUCTION_SANDBOX_SCOPES` conservent leurs gardes dans le cœur partagé. Cette reprise ne les active pas et ne réaffecte pas la fixture Classic de production à une recette fournisseur.

Avant toute livraison API : identifier la ressource existante, lire son registre SQL, préserver l’image précédente, vérifier une sauvegarde par restauration sur une base distincte et livrer le commit approuvé avec `qmaps-migrate` avant `qmaps-api`. Une publication du frontend ne réalise aucune de ces opérations. Les identités Classic et indépendantes ne sont pas interchangeables; ne pas attribuer implicitement des fiches ou abonnements entre elles.

## Vérification isolée

Le workflow PostgreSQL/API vérifie les droits SQL avec les vrais rôles et exécute le routeur HTTP sur sa pile Docker jetable. Le test HTTP crée ses comptes QMAPS sur cette pile, utilise le vrai SDK pour vérifier des signatures calculées localement et remplace uniquement les opérations réseau du fournisseur. Aucune variable du produit n’active ce fournisseur de test.

Les vérifications portent sur l’identité et la propriété, les origines, le corps signé exact, la répétition d’un Checkout, l’échec atomique après insertion d’un reçu, son nouvel essai, la déduplication, la projection propriétaire, le portail et la révocation des sessions. Le test de faute SQL ajoute puis retire sa contrainte uniquement après identification des conteneurs jetables. Les tests Edge conservent leurs cas de compatibilité et leur vérification de signature hors réseau.

Ces preuves isolées ne remplacent pas un Checkout réel dans le Sandbox confirmé, une livraison signée par Stripe, le rapprochement du reçu persistant, le rejeu fournisseur, le portail et l’annulation. L’acceptation de ces étapes doit rester datée et séparée des résultats CI.

### Reçu du 6 décembre 2026

La [PR #297](https://github.com/takatakca/qmaps/pull/297), head `d4c582c543dff93edd04cd33ea806e1b046f45cf`, a passé les quatre workflows avant fusion : [CI](https://github.com/takatakca/qmaps/actions/runs/47691173708), [PostgreSQL/API](https://github.com/takatakca/qmaps/actions/runs/47691173748), [parcours marchand/visiteur](https://github.com/takatakca/qmaps/actions/runs/47691173651) et [Edge Deno](https://github.com/takatakca/qmaps/actions/runs/47691173645). Le test HTTP, le test SQL et la mise à niveau/retour arrière ont été exécutés sur PostgreSQL jetable; les signatures ont été vérifiées avec le vrai SDK Stripe et un transport fournisseur simulé. Détails et portée dans le [rapport du 6 décembre](qmaps-production-verification-2026-12-06.md#port-stripe-node-intégré--preuves-de-recette-isolée).

Cette validation inclut la migration 022 sur la pile CI. Son application dans la base de production n’a pas été vérifiée et n’est pas déduite du résultat CI ou du manifeste web.
