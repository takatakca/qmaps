# QMAPS — vérification de production du 6 décembre 2026

Signé **ChatGPT — coordination Taktak**, en exécution de la reprise demandée par Matt. Suivi canonique : [issue #17](https://github.com/takatakca/qmaps/issues/17). Les heures techniques ci-dessous sont en UTC; Toronto est à UTC−5 à cette date.

La reprise utilise les comptes QA déjà existants. Elle ne crée aucun compte, rôle, fiche, revendication, préférence ou écriture de facturation. Les seules écritures d’authentification sont les connexions normales et leurs déconnexions. Les opérations qui exigent une connexion, une clé de signature ou une décision du propriétaire sont mises en attente.

**Le projet n’est pas accepté à 100 %.** Les nouvelles preuves ci-dessous ne clôturent ni la migration de toute la pile Classic, ni le cycle de revendication administrateur, ni Stripe, ni les publications en boutique.

## Versions et écart de livraison constatés en direct

À **18:25:40–18:25:48 UTC**, huit GET anonymes, sans redirection, ont établi :

| Surface | Résultat observé |
| --- | --- |
| `qmaps.ca/qmaps-release.json` | `200`, SHA `f0ccc86698b19fd2c3ff80b899ca141cb05ce2e3` |
| `www.qmaps.ca/qmaps-release.json` | `200`, même SHA web |
| `qmaps.takatak.ca/qmaps-release.json` | `200`, même SHA web |
| `api.qmaps.ca/v1/release` | `200`, SHA API `90e04de5c65450e5f9e55c6f43a79d50001c76dc` |
| Santé API directe et trois proxys | Quatre `200` JSON QMAPS/PostgreSQL |

Les manifestes sont restés conformes avant et après les contrôles authentifiés. `main` était à `f0ccc866`; aucune PR n’était ouverte au début de cette reprise. Les PR [#292](https://github.com/takatakca/qmaps/pull/292), [#293](https://github.com/takatakca/qmaps/pull/293) et [#294](https://github.com/takatakca/qmaps/pull/294) sont déjà fusionnées.

Pendant la consolidation, `main` a avancé à `fc74a578266b4326ede3e5244ab3e6a25d631357` avec deux commits de documentation (`WORKLOG.md` et l’audit concurrentiel du 6 décembre). Ces ajouts ont été conservés. Les observations horodatées ci-dessous restent attribuées au code effectivement servi pendant leur exécution; ce nouvel historique Git ne constitue pas, à lui seul, un reçu de déploiement.

**La nouvelle lecture d’abonnement reste absente de l’API servie.** De **18:27:05 à 18:27:07 UTC**, les quatre GET anonymes vers `/places/{id}/billing/subscription`, sur l’API directe et les trois proxys, ont renvoyé `404` JSON `{"error":"Introuvable"}`. Le code actuel attend `401` JSON pour un invité. La fiche publique de référence est celle du contrôle antérieur; aucune donnée de cette fiche n’a été changée.

Le delta serveur comprend `021-owner-billing-subscription-read.sql` et la route de lecture. La publication du frontend ne les installe pas. **Aucun déploiement ni migration n’a été exécuté pendant cette reprise; le registre physique de migrations n’a pas été relu.** Le recensement de 20 migrations du 5 décembre reste historique. L’application de la migration 021 doit être vérifiée dans la vraie base avant de décider de l’opération suivante.

Le gate historique de 44 assertions du 5 décembre n’a pas été rejoué et n’est pas présenté comme un nouveau résultat de 48 assertions. Le défaut supplémentaire a été vérifié par les quatre sondes ciblées ci-dessus.

Un contrôle ciblé supplémentaire de **18:52:00 à 18:52:08 UTC** confirme les deux routes originales : `GET /places/{id}/claim` et `GET /places/{id}/profile` répondent toutes deux `401` JSON exact `{"error":"Connexion requise"}` sur l’API directe et chacun des trois proxys. Ces **huit GET anonymes réussis**, sans redirection ni mutation, prouvent leur présence actuelle. Ils ne prouvent pas une revendication envoyée ni une modification propriétaire autorisée.

## Client indépendant — authentification et lectures

De **18:33:45.903 à 18:35:42.126 UTC**, le mode existant `--live-qa --client-only` a utilisé les deux comptes QA indépendants sur les trois domaines web.

- Six connexions normales `200`, suivies de la confirmation des six identités attendues.
- Cookies `Secure`, `HttpOnly`, `SameSite=Strict`, `Path=/`, sans attribut `Domain`.
- Favoris vides pour les deux comptes; une préférence préexistante pour le client et aucune pour l’observateur. Aucune préférence ni aucun favori écrit.
- Six refus de console `403` JSON QMAPS.
- Six déconnexions `204`, puis six cookies rejetés avec `401` JSON `{"error":"Session expirée"}`.
- Révisions web `f0ccc866` et API `90e04de` stables avant et après.

Ce lot comporte **72 requêtes : 60 GET et 12 POST limités à login/logout**. Le premier validateur local attendait à tort le message `Connexion requise` après révocation. Le contrat déployé utilise `Session expirée`; le suivi a confirmé les six refus sans nouvelle connexion ni nouvelle déconnexion. Le reçu initial et le suivi sont conservés, sans présenter cette correction du validateur comme un défaut applicatif.

### Historique des revendications et contexte de compte

Une seconde passe, limitée au domaine canonique, s’est déroulée de **18:39:44.142 à 18:39:52.119 UTC** :

| Lecture | Résultat pour chacun des deux comptes |
| --- | --- |
| Identité après connexion normale | Identité exacte confirmée |
| `/me/claims`, contexte propre | `200`, `items: []`, `nextAfter: null` |
| `/me/places`, contexte propre | `200`, liste vide |
| Historique avec le contexte de l’autre compte | `409`, JSON `Session modifiée` |
| Cache de l’historique et du refus | `private, no-store` |
| Déconnexion et réutilisation du cookie | `204`, puis `401` JSON `Session expirée` |

Ce lot comporte **16 requêtes : 12 GET et quatre POST login/logout**. L’API canonique est restée sur `90e04de`. **Les huit sessions indépendantes ouvertes dans les deux lots sont révoquées.** Aucun couple propriétaire/fiche préexistant n’a été découvert; ces deux comptes ne peuvent donc pas prouver une lecture propriétaire positive ni une revendication déjà approuvée.

## Classic — authentification, fiche privée et facturation en lecture

De **18:42:35 à 18:43:30 UTC**, les deux comptes QA Classic préexistants ont été utilisés par leur connexion normale, avec la clé publique effectivement exposée par le module web courant. Aucun privilège de service n’a été utilisé.

| Contrôle HTTP réel | Résultat |
| --- | --- |
| Deux connexions, puis identité après connexion et avant déconnexion | `200`, identités exactes et marqueurs QA conformes |
| Rôles propres | Deux comptes non administrateurs; rôle marchand présent uniquement chez le propriétaire |
| Lecture de la fiche privée exacte | Une ligne pour le propriétaire, zéro pour l’autre compte et zéro pour l’anonyme |
| Champs de référence de la fiche | Nom, description, adresse, ville, états inactif/fermé/non revendiqué et coordonnées NULL inchangés |
| Abonnements et événements de facturation | Zéro ligne pour chacun des deux comptes dans chacune des deux tables |
| Déconnexions locales | Deux `204`; sessions de rafraîchissement concernées fermées, jetons retirés du nouveau registre privé |

Ce lot comporte **17 requêtes : 13 GET et quatre POST login/logout**, sans redirection ni nouvelle tentative automatique. Aucun compte, rôle, fiche, abonnement, événement ou réglage fournisseur n’a été créé ou modifié. Les déconnexions locales ne prétendent pas invalider instantanément les JWT d’accès déjà émis.

Cette preuve porte sur l’authentification et les lectures du backend Classic encore utilisé. Elle ne constitue ni un nouveau parcours navigateur connecté, ni une approbation de revendication sur l’API indépendante, ni une recette Stripe. Le reçu expurgé ne contient aucun identifiant QA, nom de compte, courriel, mot de passe ou jeton.

## Parcours public dans le navigateur

Le navigateur connecté au poste du propriétaire était indisponible dans ce fil. Le parcours public a été réalisé dans le navigateur cloud, sans authentification. Le module effectivement chargé était `/assets/index-CMUFgQq2.js`, relevé dans le DOM à **18:33:18.073 UTC**. Une lecture distincte de l’index canonique a retrouvé exactement ce module; les manifestes HTTP contemporains donnent `f0ccc866`. Cette association ne prétend pas qu’un manifeste a été lu dans le navigateur à cet instant précis.

| Interaction réellement effectuée | Résultat visible |
| --- | --- |
| Ville `Orléans`, saisie `plombier`, clic sur la suggestion `Plombiers` | Route `category=plumbers`, deux résultats : Entrepreneur Dufduff inc. et 681291 Ontario inc. |
| Ouverture de `Toutes les catégories`, recherche `électricien`, sélection `Électriciens` | La catégorie change, la ville est conservée; état vide explicite à Orléans |
| Effacement de la ville puis recherche | La ville disparaît de l’URL, la catégorie reste sélectionnée, 24 résultats affichés |
| Passage à `Carte` | Message explicite : aucune fiche de ce lot à afficher sur la carte, liste toujours accessible. Aucun marqueur géocodé n’est revendiqué comme vérifié |
| Retour à la liste et ouverture de Houle électrique inc. | Fiche publique, ville Saint-Célestin, provenance affichée, états « aucune photo » et « aucun avis » |
| Clic sur `Demander la gestion de cette fiche` | Ouverture de `/compte` avec la même référence de fiche et `mode=revendication`, formulaire de connexion affiché |

Aucune revendication n’a été envoyée. Aucune connexion navigateur n’a été effectuée pendant ce lot. Les parcours authentifiés de cette reprise sont les contrôles HTTP explicitement décrits plus haut. Ouvrir une fiche avec une session indépendante active peut enregistrer une préférence de consultation; le parcours public a donc été maintenu anonyme.

## Stripe et accès de livraison

Trois GET anonymes uniques, de **18:36:01 à 18:36:04 UTC**, sans corps, signature ni identité, ont donné :

| Endpoint sous `https://qmaps.ca/qmaps-api/functions/v1/` | Résultat |
| --- | --- |
| `create-merchant-checkout-session` | `503`, JSON `provider_not_configured` |
| `create-merchant-billing-portal-session` | `503`, JSON `provider_not_configured` |
| `stripe-webhook` | `503`, JSON `provider_not_configured` |

Aucun appel fournisseur, paiement, portail, événement signé, rejeu ou annulation n’a été exécuté. Le protocole courant réserve la recette Sandbox à la [préproduction isolée](preproduction-verification-stripe-sandbox.md); les données QA Classic de production ne sont pas réaffectées à cette recette.

La navigation vers la ressource Coolify existante `qmaps-api-postgresql` a abouti à `https://coolify.takatak.ca/login`, avec son formulaire de connexion. Aucun identifiant n’a été saisi et aucun nouveau transfert de contrôle n’a été demandé. Le [workflow SSH 47655692233](https://github.com/takatakca/qmaps/actions/runs/47655692233) est `completed/skipped` sur `f0ccc866`; sa configuration ne publie que `dist/` et ne constitue pas une voie de déploiement de cette API Compose.

## CI et applications natives

Sur le SHA exact `f0ccc866`, les workflows [CI](https://github.com/takatakca/qmaps/actions/runs/47655387697), [PostgreSQL/API](https://github.com/takatakca/qmaps/actions/runs/47655387612) et [marchand/invité](https://github.com/takatakca/qmaps/actions/runs/47655387660) ont réussi.

Le [run natif 47655387613](https://github.com/takatakca/qmaps/actions/runs/47655387613) a échoué uniquement à l’étape de signature Android de production : la clé de téléversement n’est pas configurée. La compilation, les vérificateurs et le vrai parcours émulateur ont réussi; iOS a réussi sa compilation. Ces résultats CI ne prouvent ni un nouveau paquet de distribution signé, ni une installation sur appareil physique, ni une soumission en boutique. Aucun correctif n’a été ajouté pour contourner la garde de signature.

## Publication complémentaire — correctif de la liste des conversations

Les [PR #295](https://github.com/takatakca/qmaps/pull/295) (reçus) et [#296](https://github.com/takatakca/qmaps/pull/296) (isolation de la liste des conversations) ont été fusionnées après les trois suites CI réussies sur leurs heads exacts. La seconde corrige une réponse tardive de l’ancien compte, reproduite en recette locale, et distingue une lecture indisponible d’une boîte vide. Ses 26 tests ciblés et ses reçus CI ne sont pas présentés comme une reproduction en production.

De **19:02:19 à 19:02:31 UTC**, les trois manifestes web servent `d94b357da028c876725425004eafaa0005781d34`; le manifeste API sert toujours `90e04de`. Le module canonique est `/assets/index-Czq4zQvb.js`, empreinte SHA-256 `85efb3329c8a0ce1adb0c2ada46e751bc6fee1f12a5463509985b615ac5c68de`.

À **19:04 UTC**, un vrai rechargement de la fiche publique puis l’ouverture de `/messages` dans le navigateur cloud ont chargé ce même module. La page Messages s’affiche pour l’invité; `/messages/new` demande de se connecter avant de rechercher un destinataire, et le lien de retour fonctionne. Aucun compte connecté ni message n’a été utilisé dans ce passage. La course entre comptes n’est donc pas déclarée vérifiée en production. Le backend n’a pas été publié par cette fusion web.

## Port Stripe Node intégré — preuves de recette isolée

La [PR #297](https://github.com/takatakca/qmaps/pull/297) est fusionnée en `107485a1c57d08526eb2fdeda6958a30d523e11d`. Avant fusion, les quatre workflows étaient réussis sur son head exact `d4c582c543dff93edd04cd33ea806e1b046f45cf` : [CI](https://github.com/takatakca/qmaps/actions/runs/47691173708), [PostgreSQL/API](https://github.com/takatakca/qmaps/actions/runs/47691173748), [marchand/visiteur](https://github.com/takatakca/qmaps/actions/runs/47691173651) et [Stripe Edge](https://github.com/takatakca/qmaps/actions/runs/47691173645).

De **19:29:39 à 19:29:46 UTC**, les trois manifestes web ont répondu `200` sur `107485a1c57d08526eb2fdeda6958a30d523e11d`. L’API directe, relue dans ce même lot, sert toujours `90e04de5c65450e5f9e55c6f43a79d50001c76dc`. L’index et le module `/assets/index-Czq4zQvb.js` sont inchangés, avec l’empreinte SHA-256 déjà consignée. Ce reçu de sept GET anonymes, dont deux lectures canoniques espacées avant/après propagation, établit la publication web; **le port Node et 021/022 ne sont pas livrés par cette publication**.

Le backend Node utilise maintenant le même cœur de facturation que les entrées Edge, avec une identité QMAPS vérifiée et six fonctions PostgreSQL privées de la migration additive `022-node-stripe-billing.sql`. Le contrat, les variables serveur et les limites de bascule sont décrits dans [Stripe — API indépendante](stripe-independent-api.md). Aucun rôle de service, droit de contournement RLS ou accès direct aux tables de facturation n’est ajouté au gateway.

Dans la pile **jetable**, le test HTTP a réellement réussi à **19:25:09 UTC** : sessions QMAPS, séparation cookie/Bearer, contrôles de compte/propriété/origine, premières créations Checkout concurrentes, signatures, rejet de BOM/UTF-8 altéré, transaction annulée puis rejouée, déduplication, lecture propriétaire et quatre sessions révoquées. Le test SQL a réussi à **19:25:30 UTC**; le scénario de mise à niveau puis retour à l’ancienne image sur le même volume à **19:25:07 UTC**. Le contrôle Deno a aussi vérifié les imports Edge exacts et le reçu signé hors réseau.

Le transport fournisseur de ces tests est **simulé**. Le SDK et la cryptographie sont réels; aucun Checkout Stripe authentique, paiement, événement émis par Stripe ou déploiement de l’API publique ne découle de ces résultats. Deux défauts des nouveaux lanceurs ont été corrigés après CI : lecture d’une URL de fichier Node et lecture SQL STABLE combinée à une mutation dans une même expression. Les reçus des deux candidats échoués sont conservés séparément du candidat final vert.

## Pages publiques de confidentialité et de fermeture

De **19:25:53 à 19:26:08 UTC**, le navigateur anonyme a chargé `/privacy` en anglais, puis en français après sélection de FR. Le nom du responsable Pierre Lévesque et le contact public sont affichés. Le lien vers `/account-deletion-policy` fonctionne; cette page distingue la fermeture d’un compte QMAPS de celle d’un compte Classic. Son lien QMAPS ouvre `/compte/fermeture`, qui exige la connexion par identifiant; le lien de retour à la politique fonctionne aussi.

Le DOM de l’entrée de fermeture charge `/assets/index-Czq4zQvb.js`. Aucun identifiant n’a été saisi, aucun formulaire n’a été envoyé et aucune fermeture n’a été demandée. Cette observation établit la navigation et les textes rendus, sans certifier la conformité juridique ni le traitement effectif d’une suppression.

## Étapes encore ouvertes

1. Retrouver un accès opérateur existant à la ressource API, relire son registre réel, vérifier une sauvegarde par restauration, puis livrer la révision approuvée en inventoriant les migrations 021 et 022. Exécuter ensuite le gate de 48 assertions, les lectures privées d’abonnement appropriées et les contrôles de présence des nouvelles routes de facturation. Ne pas activer Stripe en production pour réaliser la recette Sandbox.
2. Vérifier les lectures propriétaire/administrateur avec des comptes et attributions indépendants préexistants autorisés. Les deux QA ordinaires disponibles n’ont aucune fiche attribuée. Les écritures de revendication, décision et nettoyage restent sur la pile jetable selon le protocole courant.
3. Terminer la migration des chemins Classic Auth, données, stockage et fonctions vers l’API QMAPS, avec comparaison d’intégrité et bascule vérifiée. Le port backend Stripe #297 ne migre pas les écrans marchands ni leurs URL de retour : cette intégration reste du travail applicatif ouvert. Ne retirer aucun service avant preuve de parité.
4. Configurer la préproduction Stripe autorisée et obtenir les vrais reçus Checkout, webhook signé, abonnement, rediffusion, portail et annulation. Les trois `503` ne constituent pas une acceptation du paiement.
5. Fournir les éléments de signature autorisés, vérifier les vrais fichiers installables sur appareil, puis compléter séparément les soumissions Play, Amazon et Apple. Aucun achat ou abonnement effectué.

La reprise conserve les faits du [journal Drive QMAPS](https://docs.google.com/document/d/13oYdHkyD5SGCQ_M0JkZ1xBV6ZNQFxZhSZR5vADbC1r0), leur date et leurs limites. Elle ne réattribue pas les anciens reçus au frontend du jour et ne clôture pas l’issue #17.
