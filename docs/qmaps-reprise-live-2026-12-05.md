# QMAPS — reprise LIVE du 5 décembre 2026

Signé **Taktak**. Horaires utilisateur : Toronto (UTC−05). Ce reçu reprend le
fil « Production Verification Status » et l’[issue #17](https://github.com/takatakca/qmaps/issues/17).
Il distingue les lectures LIVE de la CI et des preuves historiques.

## Résultat de cette reprise

La [PR #293](https://github.com/takatakca/qmaps/pull/293) existante a été relue
et fusionnée après réussite de ses trois workflows sur le head exact
`f44fd5aae489a89a894314e2ee5f8ee4a495b020` :
[CI](https://github.com/takatakca/qmaps/actions/runs/47595583531),
[PostgreSQL/API](https://github.com/takatakca/qmaps/actions/runs/47595583602),
[parcours marchand/invité](https://github.com/takatakca/qmaps/actions/runs/47595583596).
La fusion est `47ab9a46ac3d843bcc7fda288c24b08ab639fc64`.

La correction rend explicite l'indisponibilité d'une lecture d'abonnement 404
et propose uniquement de refaire le GET pour le même compte et la même fiche.
Le contrôle public exige désormais cette route sur les quatre hôtes. Une 404
reste un échec; elle n'est pas assimilée à une absence d'abonnement.

De **22 h 12 min 40 s à 22 h 12 min 46 s**, les trois manifestes Web de
`qmaps.ca`, `www.qmaps.ca` et `qmaps.takatak.ca` ont répondu HTTP 200 JSON,
`Cache-Control: no-cache`, avec le SHA de fusion `47ab9a46…`.
Cette preuve établit la livraison Web. Le bouton authentifié n'a pas été
actionné dans cette reprise, faute de session QMAPS autorisée disponible.

L'API directe servait toujours
`90e04de5c65450e5f9e55c6f43a79d50001c76dc`, HTTP 200 JSON et `no-store`.
Fusionner ou livrer le Web ne met pas à jour cette ressource distincte.

## Contrôle des routes de production

Une seule invocation du vérificateur issu du commit de fusion s'est exécutée
de **22 h 11 min 06,630 s à 22 h 11 min 15,202 s**. Elle a effectué uniquement
des GET anonymes, sans compte, cookie, écriture métier ni appel de paiement.

**44 assertions réussies sur 48; sortie 1.**

| Contrôle LIVE | Résultat |
| --- | --- |
| Révision API, quatre origines avant et après | 90e04de stable, conforme au SHA demandé |
| Santé PostgreSQL, quatre origines | Réussite |
| Annuaire, comptes/préférences protégés, pagination | Réussite |
| Seize lectures claim/manage sans session | Refus 401 JSON attendus; l'ancien blocage 404 de ces routes est dépassé |
| Lecture d'abonnement sur les trois proxys et l'API directe | Quatre 404 JSON, alors que le contrat exige 401 JSON |

Le fichier [de preuves brutes](qmaps-live-reprise-2026-12-05.txt) contient
la commande, les horodatages UTC, chaque assertion, le code de sortie et les
lectures suivantes des manifestes et de la configuration de facturation.
La fiche publique de contrôle n'a pas été modifiée.

Ces refus anonymes ne prouvent pas une revendication approuvée, une lecture
propriétaire positive ou un parcours administrateur connecté.

## Blocages constatés dans cette session

| Élément | Observation actuelle | Suite nécessaire |
| --- | --- | --- |
| Hébergement API | Le navigateur local n'est pas rattaché à cette conversation; le navigateur disponible ouvre `https://coolify.takatak.ca/login` avec le formulaire de connexion | Connexion à la ressource Coolify existante, puis opérations ci-dessous |
| Parcours connecté QMAPS | `/compte` affiche « Connexion par identifiant » et ses champs vides | Utiliser un compte propriétaire ou administrateur existant et autorisé, et sa fiche/revendication; ne pas créer de rôle pour contourner ce manque |
| Fournisseur Stripe | La liste des comptes est refusée `UNAUTHORIZED`, connexion à réauthentifier; aucun compte ni mode LIVE n'a pu être identifié | Reconnexion du connecteur, puis identification exacte de QMAPS LIVE et consultation des preuves existantes |
| Facturation publiée | Un GET anonyme par endpoint Checkout, portail et webhook retourne `503 provider_not_configured` | Configuration du fournisseur à examiner après accès; aucun paiement ni événement fournisseur n'a été déclenché |

La demande sécurisée de reconnexion Stripe a été présentée. Les identifiants de
connexion, secrets, comptes QA et données financières privées ne figurent pas
dans ce reçu.

## Déploiement API préparé, non exécuté

Le delta de production serveur entre `90e04de…` et `47ab9a46…` ajoute la
migration `021-owner-billing-subscription-read.sql` et la route de lecture
correspondante. La migration crée une fonction de lecture et son droit
d'exécution; elle ne met à jour aucune donnée métier.

1. Identifier la ressource Compose **qmaps-api-postgresql**, sa base et l'image
   actuellement en service. Vérifier l'absence de déploiement concurrent et
   conserver l'image précédente pour retour arrière.
2. Relire le registre réel `qmaps_private.schema_migrations` avec les dates
   d'application. Les vingt reçus jusqu'à 020 sont historiques et doivent être
   confirmés sur la cible. Examiner tout delta supplémentaire avant déploiement.
3. Créer une archive privée `pg_dump` au format custom, sans purge, conserver
   son SHA-256 et vérifier son catalogue. Le script `backup.sh` existant purge
   au-delà des sept archives les plus récentes : ne pas utiliser cette purge
   pour ce lot.
4. Restaurer l'archive dans la base temporaire dédiée avec la procédure
   `verify-backup.sh`. Comparer explicitement les recensements et le registre
   source/restauré : le script n'effectue pas à lui seul toutes ces comparaisons.
5. Déployer le SHA exact validé sur la ressource API; `SOURCE_COMMIT` doit être
   disponible pendant le build. Contrôler la fin réussie de `qmaps-migrate`,
   l'ajout du reçu 021, les anciens reçus inchangés et le droit d'exécution.
6. Exécuter le vérificateur LIVE avec le nouveau SHA, les options
   `--claim-routes`, `--subscription-route` et `--directory-pages`.
7. Avec le compte propriétaire autorisé, relire l'abonnement de sa fiche et le
   panneau Web. Cette preuve positive reste distincte des 48 lectures anonymes.

Références : [guide serveur](../server/README.md), [Compose](../compose.qmaps.yaml),
[migration 021](../server/db/upgrades/021-owner-billing-subscription-read.sql),
[vérification authentifiée](verification-authentifiee-qmaps.md).
Le workflow SSH ne déploie que `dist/`; il n'est pas une voie de déploiement de
cette API. Aucun nouveau mécanisme d'accès ni aucune permission n'a été créé.

## Périmètre et coordination

Instruction de la présente conversation : **LIVE seulement, aucun achat,
aucun envoi externe sans le oui de Matt par item**. Les anciens scénarios
Sandbox ne sont pas exécutés dans cette reprise. Les recettes CI restent des
preuves du code et ne remplacent aucune acceptation LIVE.

Le journal Drive QMAPS a été relu et complété en place; ses preuves du début de
journée (`1644bc35…`) sont conservées comme historiques. Le compte Drive
connecté est celui de l'équipe TAKATAK; le compte ChatGPT annoncé pour la
reprise ne prouve pas une session Coolify ou Stripe.

La note de début figure dans
[l'issue #17](https://github.com/takatakca/qmaps/issues/17#issuecomment-7450455197).
La PR #292 concerne un chantier Android distinct et n'a pas été modifiée.
L'issue #17 reste ouverte : API d'abonnement, reçus connectés positifs et
facturation fournisseur LIVE ne sont pas terminés.

— Taktak
