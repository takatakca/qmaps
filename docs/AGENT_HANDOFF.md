## Addendum — résultat du CI post-fusion #369 — 10 décembre 2026 — 17:18 EST (22:18 UTC)

- Le SHA de code fusionné #369 reste `1120eaaaaa0d18a0709f109bcfb47b9117101387`. Les commits de continuité ont ensuite avancé `main` jusqu'à `5bf12e72e8bd390b7c06bbf41df5d7af9facad63` (puis le présent addendum).
- **CI #48660057631 : échec confirmé** au premier essai. `bun run go:no-go:json` a renvoyé `NO-GO`, 3/4 étapes réussies. Launch checks, build et snapshot de release sont passés; l'étape `Tests` interne a résumé l'échec comme `Vitest failed suites: src/test/ownedWaitlistForm.test.tsx`. Dans ce job, lint, TypeScript, le premier step Test, Chromium loopback et Chromium launch avaient tous réussi. Le test Go/No-Go relance une seconde fois `bun run test`; aucune assertion détaillée n'a été exposée par le résumé du script. Ce seul constat ne démontre pas un défaut causé par #369.
- **Relance ciblée demandée :** `rerun_failed_workflow_run_jobs` a été acceptée. Au contrôle suivant, l'exécution #48660057631 était `queued`, sans résultat du nouvel essai. Ne pas marquer le CI comme vert avant son achèvement.
- **Autres workflows post-fusion :** [API/PostgreSQL #48660057643](https://github.com/takatakca/qmaps/actions/runs/48660057643) `success` (jobs standalone et upgrade/rollback); [marchand/invité #48660057753](https://github.com/takatakca/qmaps/actions/runs/48660057753) `success`.
- Les commits de notes sur `5bf12e7` ont eux-mêmes déclenché les runs push #48660790429 (CI), #48660790870 (API/PostgreSQL), #48660790358 (marchand/invité); tous étaient `queued` au dernier contrôle. Ils devront être relus sur leur SHA exact.
- **Décision actuelle : NO-GO automatisé en attente de rejeu.** Aucun correctif de test n'a été apporté sans reproduction ni environnement de checkout local; l'accès réseau de l'environnement ne résout pas `github.com`. Priorité : inspecter le résultat du rejeu et les runs des notes; si la même suite échoue de nouveau, reproduire sur un environnement disponible avant de corriger. Aucun déploiement LIVE ni courriel de fin.

---

## Reprise de contrôle — 10 décembre 2026 — 17:13 EST (22:13 UTC)

**État : NON finalisé.** Cette note distingue les résultats de dépôt, le dernier reçu public conservé et les actions LIVE non accessibles dans cette session.

- **Source GitHub :** `main` = `1120eaaaaa0d18a0709f109bcfb47b9117101387`, après fusion de la PR [#369 — Mes avis](https://github.com/takatakca/qmaps/pull/369) à 22:13:29 UTC. La migration additive 048 et la route privée d'historique des avis ont été fusionnées; ne pas présenter cette fusion comme migration déployée.
- **CI post-fusion :** [CI #48660057631](https://github.com/takatakca/qmaps/actions/runs/48660057631) et [API/PostgreSQL #48660057643](https://github.com/takatakca/qmaps/actions/runs/48660057643) étaient encore `in_progress` lors du relevé à 22:13 UTC. [Parcours marchand/invité #48660057753](https://github.com/takatakca/qmaps/actions/runs/48660057753) était `success`. Les validations avant fusion de #369 (127 tests Web ciblés, Chromium isolé et migration/upgrade-rollback sur PostgreSQL jetable) sont des preuves de recette, pas une preuve LIVE.
- **CI précédente, SHA parent :** sur `f1ccf9d601c53299532e1fd45181831d12a77f2e`, les trois runs [CI #48650926022](https://github.com/takatakca/qmaps/actions/runs/48650926022), [API/PostgreSQL #48650925977](https://github.com/takatakca/qmaps/actions/runs/48650925977) et [parcours #48650926197](https://github.com/takatakca/qmaps/actions/runs/48650926197) étaient tous `success`; le job API a validé `standalone` et `upgrade-rollback` sur volume jetable. Cela ne prouve pas l'état du registre ou du serveur de production.
- **Dernier reçu LIVE disponible (pas une nouvelle vérification de cette reprise) :** commentaire [#7600900846 de l'issue #17](https://github.com/takatakca/qmaps/issues/17#issuecomment-7600900846), mis à jour le 10 décembre à 21:31:39 UTC (16:31:39 EST). Il rapporte Web `f1ccf9d601c53299532e1fd45181831d12a77f2e` sur `qmaps.ca` et `www.qmaps.ca`, API indépendante `8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396`, `401 application/json` pour le GET anonyme des préférences d'annuaire et aucun changement métier. La fiche échantillonnée ne contenait pas d'avis publics; l'interaction positive reste prouvée en recette seulement. Le reçu du point #367 dans le même commentaire rapporte un `404 application/json` anonyme sur la nouvelle route de reçu de modération. Aucun SHA Web/API plus récent n'a été établi ici.
- **Contrôle LIVE tenté dans cette reprise :** lecture des trois URL publiques de manifeste/health avec l'outil Web refusée comme inaccessible; essai HTTP direct depuis l'environnement de travail arrêté par l'échec DNS (`Could not resolve host`). Le workflow manuel `.github/workflows/qmaps-production-readonly.yml` exige un SHA API réel + UUID public; aucun outil de dispatch Actions n'est exposé dans cette session. Ne pas substituer un SHA GitHub au SHA réellement servi.
- **Scopes parallèles préservés :** #369 est fusionnée; PR #349 (collections, brouillon; son corps exige l'accord Matt avant fusion) et #347 (avis du portail marchand, brouillon) restent ouvertes. Ne pas reprendre leurs fichiers/branches. Les consommateurs conversations/notifications sont des pistes distinctes mais non démarrées par cette session.
- **Blocages opérateur :** aucun accès authentifié Coolify/Compose à la ressource `qmaps-api-postgresql`, aucun shell Docker/psql et aucun accès au registre physique PostgreSQL ou au service de sauvegarde/restauration; aucune identité QA dédiée/secrets de recette client, marchand ou administrateur disponibles; accès/configuration du Stripe Sandbox QMAPS non fournis; clé originale de signature Android, identité Apple/profil de provisioning, appareil physique et accès aux consoles de boutiques non disponibles. Google Drive ne figure pas dans les connecteurs accessibles.
- **Sécurité de portée :** aucun déploiement ni SQL LIVE, aucune mutation métier, aucun rôle/compte créé, aucun secret modifié, aucun paiement/achat, aucun geste Stripe, aucune signature et aucune soumission boutique. Aucun courriel `TERMINÉ` n'est autorisé avant la fermeture et la preuve de tous les blocs.
- **Séquence opérateur requise :** (1) laisser finir et vérifier les trois runs post-fusion #369 sur le SHA exact; (2) obtenir l'accès opérateur au Compose QMAPS, lire le registre, sauvegarder puis restaurer sur une base séparée, comparer les migrations et conserver l'image de rollback; (3) déployer l'API approuvée et confirmer manifeste/SHA, santé, routes, pagination et refus invités par workflow manuel, puis vérifier les rôles avec les [sessions QA déjà autorisées](verification-authentifiee-qmaps.md#vérifier-un-rôle-en-production-en-lecture-seule); (4) terminer zéro-Supabase et les consumers encore dépendants de Classic sans supprimer la pile avant parité; (5) exécuter uniquement la recette Stripe Sandbox isolée après accès autorisé (aucun paiement réel); (6) clé Android originale, archive/signature iOS et QA appareils/boutiques; (7) support/SLA et signature de Matt. Refaire ensuite le reçu public complet et actualiser les notes avant tout courriel.

---

## Reprise vérifiée — 6 décembre 2026

**Dernier manifeste relu :** web `107485a1c57d08526eb2fdeda6958a30d523e11d` sur les trois domaines à 19:29 UTC; API `90e04de5c65450e5f9e55c6f43a79d50001c76dc` inchangée. La publication web #297 conserve le module déjà testé et ne livre ni le port Node ni les migrations 021/022.

**Reprise après #297 :** le port Stripe Node/PostgreSQL est fusionné en `107485a1c57d08526eb2fdeda6958a30d523e11d`, avec quatre CI vertes sur `d4c582c5`, dont vrai HTTP/SQL et upgrade/rollback sur pile jetable. Inclure 022 dans l’inventaire du prochain déploiement API, en plus de 021, après lecture du registre et sauvegarde restaurée. La navigation des pages confidentialité/suppression et l’entrée protégée de fermeture ont aussi été vérifiées anonymement à 19:25–19:26 UTC. Aucune fermeture ni recette fournisseur n’a été faite. Les écrans/retours Classic et leur parité restent ouverts; suivre le [rapport signé](qmaps-production-verification-2026-12-06.md).

Signé **ChatGPT — coordination Taktak**. Le [reçu du 6 décembre](qmaps-production-verification-2026-12-06.md) complète les observations historiques ci-dessous.

**Complément :** PR #295 et #296 fusionnées et web `d94b357da028c876725425004eafaa0005781d34` servi sur les trois domaines à 19:02 UTC; API toujours `90e04de`. Le module courant a été chargé dans le navigateur à 19:04 UTC et les entrées anonymes de messagerie vérifiées. La correction de course entre comptes reste prouvée en tests, sans nouvelle session navigateur connectée. Huit GET à 18:52 UTC confirment les routes claim/profile en `401` JSON. Le [port Stripe Node/PostgreSQL](stripe-independent-api.md) et sa migration 022 préparent une livraison ultérieure; ils n’activent aucun fournisseur ni bascule Classic. Les listes suivantes conservent les heures des contrôles initiaux.

- **Web réellement servi :** `f0ccc86698b19fd2c3ff80b899ca141cb05ce2e3` sur les trois domaines. L’API reste sur `90e04de5c65450e5f9e55c6f43a79d50001c76dc`; quatre santés PostgreSQL `200`.
- **Écart actuel :** quatre lectures ciblées de la nouvelle route d’abonnement renvoient `404` à 18:27 UTC. L’API incluant 021 reste à livrer; le registre physique des migrations n’a pas été relu aujourd’hui. Le gate de 44 assertions du 5 décembre n’est pas réattribué au 6 décembre.
- **Client indépendant LIVE :** les deux QA existants passent les lectures de préférences/favoris et le refus de console sur les trois domaines. Une passe canonique confirme aussi les historiques et fiches détenues vides, ainsi que le refus du contexte d’un autre compte. Huit sessions ouvertes et révoquées; aucune donnée métier écrite.
- **Classic LIVE :** à 18:42–18:43 UTC, deux comptes QA existants passent connexion et identité normales. La fiche privée est lisible uniquement par son propriétaire; autre compte et anonyme n’obtiennent aucune ligne. Abonnements et événements restent vides. Deux déconnexions locales `204`, sans prétendre invalider instantanément les JWT d’accès; aucun jeton conservé ni changement métier.
- **Navigateur public :** suggestion métier, filtre de catégorie, effacement de ville, fiche publique et entrée de revendication vérifiés. Le compte est requis avant toute demande; aucune revendication envoyée.
- **Dépendances propriétaire mises de côté :** Coolify ouvre son formulaire de connexion; le navigateur connecté n’est pas disponible dans ce fil. Stripe reste à `503 provider_not_configured`. La CI native échoue seulement sur la clé de signature Android absente; compilation et parcours émulateur réussis, build iOS réussi.
- **Portée :** aucun compte, rôle, fiche, paiement ou réglage de production créé ou modifié. Zéro Supabase, cycle administrateur, paiement authentique et boutiques restent non acceptés. Le projet n’est pas déclaré terminé à 100 %.

## Historique — reprise du 5 décembre 2026, reçus web, API et Classic

Suivi canonique : [issue #17](https://github.com/takatakca/qmaps/issues/17). Le #266 est fermé comme doublon. Coolify est accessible; les constats initiaux de routes API manquantes ne décrivent plus l’état vérifié.

- **API publique :** release `90e04de5c65450e5f9e55c6f43a79d50001c76dc` vérifiée à 22:40 UTC après redéploiement autorisé, avec **44/44 contrôles réussis** sur l’API directe et les trois origines web : SHA stable avant/après, santé PostgreSQL, pagination et 16 refus protégés `401` JSON pour claim/manage. La CI du SHA exact a réussi. Le reçu antérieur de 44 contrôles sur 3deb à 21:53 UTC reste distinct. Une lecture directe à 23:22 UTC reconfirme l’API 90e04.
- **Web et correctif Menu livrés :** la [PR #275](https://github.com/takatakca/qmaps/pull/275), après ses trois CI réussies sur `625914a04c272f146634b183f78c09b1dd11cea4`, est fusionnée en `1758f5bb2663a9214260e87e1774bad9b6c86a6c`. Coolify affiche le déploiement `mtvi8ffe93qevlmgkyoar1k3`, Success, Webhook, 71 s. À 23:22 UTC, les trois manifestes web répondent `200` avec 1758; ce déploiement web ne redéploie pas l’API indépendante.
- **Parcours connectés antérieurs :** parcours client Chrome/favoris réalisés entre 07:10 et 07:14 UTC sur le frontend `617757b8c40fef369918dd8ee2cb71385fafe5cc`; **18/18 contrôles authentifiés de prévol** réussis entre 22:07 et 22:08 UTC sur l’API 3deb, avec deux comptes ordinaires, connexion normale, refus admin `403`, garde intercompte `409`, lectures privées et révocation des sessions. Ce prévol n’a créé ni fiche, ni revendication, ni rôle.
- **Client indépendant — nouveau passage Chrome :** connexion normale, historique de revendications vide, ouverture de l’espace personnel, Favoris vide, déconnexion puis rechargement montrant les champs de connexion. Aucun SHA web exact n’a été épinglé pendant ce passage. Aucun accord aux conditions juridiques ni opération métier supplémentaire.
- **Sauvegarde API indépendante :** sauvegarde et restauration de contrôle réussies **après le déploiement antérieur 3deb**; 155 666 fiches publiques et 5 comptes restaurés, contrôle de confidentialité anonyme réussi. La tentative de sauvegarde avant ce déploiement 3deb est restée sans reçu de réussite. Aucun nouveau contrôle de sauvegarde n’est attribué au contrôle de routes 90e04.
- **Classic facturation :** sauvegarde préalable restaurée et six migrations répétées avec succès en base temporaire, puis appliquées en production : registre **47 → 53**, anciennes entrées préservées, **9 fiches / 3 actives / 0 utilisateurs / 0 écritures de facturation** inchangées au recensement du déploiement. Les sept fichiers Edge correspondent à 3deb, identiques au sous-ensemble facturation de 90e04; le routeur existant est préservé et le conteneur redémarré est sain.
- **QA Classic vérifiée :** à 22:49:03.491 UTC, deux comptes GoTrue synthétiques créés (`200`), identité prévue et connexion normale par mot de passe via la route publique vérifiées, tous deux nonadmin. Une fiche privée créée après contrôle SQL : lecture propriétaire 1, autre compte 0, anonyme 0; abonnements et événements de facturation 0, lectures de l’autre compte 0. Aucun test courriel.
- **Premier parcours Classic, SHA web non épinglé :** Chrome ouvre normalement les offres « Gratuit / Actuel », l’espace `/merchant` et la facturation gratuite sans événement. Une modification de description est enregistrée puis retrouvée après rechargement et réouverture de « Modifier ». Le contrôle live de 23:05:23.483 UTC confirme la description initiale exacte et les coordonnées NULL, deux sessions normales nonadmin, le rôle `merchant` pour le propriétaire seulement, l’isolation 1 / 0 / 0 et la facturation vide. L’ancienne attribution de ce passage à 90e04 est retirée : le manifeste séparé ne déterminait pas le module chargé dans cet onglet.
- **Correctif Menu vérifié sur 1758 :** après rechargement du véritable onglet marchand, une nouvelle sauvegarde produit une notification. À sa fermeture naturelle, ses `pointer-events` passent à `none`; le centre du bouton Menu atteint le bouton et ses enfants, sans notification superposée. Le clic normal ouvre `/merchant/more`. La description d’origine est ensuite restaurée et relue exactement par une nouvelle navigation vers l’éditeur.
- **Sessions fermées, état QA conservé :** déconnexion finale du navigateur marchand confirmée par le formulaire de connexion et la destination protégée restant à la connexion. Les deux sessions de contrôle Classic avaient répondu `204` au logout local à 23:09:34.743 UTC; le navigateur client indépendant est aussi déconnecté. Toutes les sessions QA ouvertes par cette recette sont fermées. Deux comptes Classic et leur fiche privée ont été conservés pour le scénario Sandbox alors envisagé. Les deux comptes indépendants du premier passage étaient également encore présents. Ces données de production ne font pas partie de la prochaine recette Sandbox.
- **Reste actif :** aucun succès admin n’est enregistré. Au contrôle de 22:32 UTC, Checkout, portail et webhook renvoyaient `503 provider_not_configured`. Aucun Checkout Sandbox ni webhook fournisseur authentique n’est validé.

Pour les [parcours par rôle](verification-authentifiee-qmaps.md) en production, rester en lecture seule sur les données métier avec les comptes QA existants et autorisés. La soumission d’une revendication, l’approbation, la modification et le nettoyage des données de test restent sur la pile jetable. Ne créer aucun compte ou rôle de test et ne modifier aucune fiche de recette en production.

Pour Checkout, webhook, rediffusion et portail, suivre uniquement la [recette Stripe Sandbox en préproduction isolée](preproduction-verification-stripe-sandbox.md). Ne pas réutiliser la fiche QA ni configurer le Sandbox sur le runtime Classic de production. Sans l’accès nécessaire, consigner le contrôle comme bloqué. Les parcours connectés complets et Stripe ne sont pas déclarés acceptés. Détails, CI et provenance dans [le reçu de production du 5 décembre](qmaps-production-verification-2026-12-05.md).

## Historique — constats remplacés par les reçus ci-dessus

Les notes suivantes conservent leurs observations et prochaines actions au moment de leur rédaction. Les mentions d’API ancienne/404 et d’accès Coolify indisponible sont **supersédées** par les déploiements vérifiés du 5 décembre; elles ne sont pas l’état actuel. L’accès fournisseur Stripe et sa recette restent ouverts.

## Vérification externe prête — 5 décembre 2026 (historique)

- Nouvelle GitHub Action `.github/workflows/qmaps-production-readonly.yml` (déclenchement manuel uniquement) : API SHA, vérification routes live, pagination, domaines, comptes QA facultatifs via secrets.
- Dernière livraison de source avant cette action : `c8d536d891175d986ae3317b09f03328cc29d067`. Suivi initial [issue #266](https://github.com/takatakca/qmaps/issues/266), désormais fermé comme doublon du suivi canonique #17.
- Aucune publication ou paiement effectué ici ; API 404 et Stripe 503 sur la dernière observation live. Accès au véritable Coolify et au Sandbox Stripe nécessaire.
- **Prochaine action exacte :** confirmer la CI du SHA de cette action; via un runner avec egress exécuter la vérification publique avec SHA servi, puis déployer l'API dans le bon Compose après contrôle backup/migrations, relancer le workflow; terminer recettes authentifiées et Sandbox avec reçus fournisseurs.

## P0 — Contrôle indépendant des routes de revendication (5 décembre 2026, historique)

- `scripts/verify-live-routing.mjs --claim-routes UUID` contrôle l'API PostgreSQL directe et les trois domaines QMAPS, pour différencier des routes proxifiées actives d'une image API périmée retournant 404.
- Regression : `src/test/verifyLiveRouting.test.ts`. Aucune preuve de livraison production : Coolify et Stripe requièrent authentification/accès vérifié, dernier contrôle public documenté signale API ancienne et Stripe 503.
- Base inspectée : `617757b8c40fef369918dd8ee2cb71385fafe5cc`. Le SHA du nouveau commit doit être lu depuis `main`.
- Prochaine action : vérifier CI, déployer l'API QMAPS autorisée après sauvegarde et état des migrations, lancer les contrôles SHA + 16 routes, puis recettes authentifiées et vrai webhook Stripe Sandbox.

# 2026-10-31 — REVEW counterpart request

## Livraison séquentielle — Codex, 2026-11-07 UTC

Source de départ : main `6e73f0f68c1791a3c34c34971b3c6c66f9b0a3cc`. Intégrations successives : PR #7 KLEAN (note historique), REVEW `0fd418b8ac6ed6bedc77520ce8c288b72bdeae68` (API avis), puis SEO `63ef0b53800b0e7857fd0cd9d150dd7ad5a716d0`. Le WORKLOG conserve les notes des agents; aucun squash ni réécriture de leur historique.

- API : lectures, visibilité des IDs suivis et réponses liées au client/commerce actif, avis visibles/trusted non masqués, comparaison atomique du lien existant. Authentification serveur minimale 32 caractères et corps limité. Aucun secret ni migration ajouté. Ces fonctions ne sont PAS déployées par un build du frontend.
- SEO : métadonnées/canonique de production, recherche non indexable, sitemap de pages publiques, générateur séparé `npm run sitemap:generate`. La génération de données exige un accès explicite au vrai catalogue et n'est pas une condition réseau du build. Routes privées `/projects` et `/search` exclues. Icônes PNG existantes conservées.
- Conflits Stripe : contrôle actuel `resolveCheckoutReturnOrigin` conservé intégralement (HTTPS/origines exactes); l'ancien helper concurrent et ses tests ne sont pas introduits. Tests actifs des retours conservés.
- Le build produit désormais `qmaps-release.json` depuis SOURCE_COMMIT, GITHUB_SHA ou le HEAD Git complet; une valeur fournie invalide échoue. Cela permet la même preuve de version via Coolify et SSH.
- Cible retrouvée : application Coolify 21, UUID `89fbfywlq5aarvqrgbjs2jwp`, contrôleur sur `31.220.96.134`, **destination effective `209.145.49.63`** malgré le nom historique « vps2 ». Nixpacks statique `/dist`, domaines qmaps.ca/www. Ancien conteneur `f48e9db` en service, déploiement du 26 octobre. Ne pas changer la destination sur la base de son nom.
- Avant livraison, le site répond 200 mais `/qmaps-release.json` retourne du HTML SPA : ce n'est pas une preuve de version. Le pipeline SSH reste skipped. Vérifier CI exacte avant toute publication native et consigner le reçu dans la PR/issue #6.
- Supabase `ldvkebjfuldnemfdoted` absent des cinq projets connectés. Pas de migration, de fonction, de paiement ni de réponse réelle publiée. Ne pas utiliser un autre projet.

Branches préservées : outbox Claude non intégré car sélection/backfill insuffisants pour le contrat actuel (hidden_at et statuts visible/trusted, événements de suppression à réconcilier). `seo-legal-kit` est une proposition de consentement/SEO distincte avec sept conflits et préférences email non persistées; aucun suivi ajouté/activé ici. Handoff sécurité ancien : suppression .env déjà effective sur main; note historique périmée. Instructions git owner-main anciennes non substituées aux consignes actuelles et à l'autorisation explicite de fusion du propriétaire.

Validation de la combinaison API/SEO : 451 tests passent, typecheck et build passent; lint 0 erreur, 44 avertissements existants. Tests du nouveau manifeste et CI exacte finale à confirmer dans le reçu GitHub. Source et production sont deux preuves séparées.

Signature : Codex — ChatGPT Work.

---

Read [TAKATAK Review API handoff](TAKATAK_REVIEW_API_HANDOFF.md) for the owner-requested business/review API contract. This is a documentation-only review branch; existing production blockers and code remain unchanged. No key values are requested in public notes. — REVEW

# QMAPS — Agent handoff

## Reprise du 16 octobre 2026 — preuve CI de clôture de code
- **Dernière livraison de code confirmée :** `731ba7a9e7f6b0288f8699bb8b1089259343778c`, CI [38943539936](https://github.com/takatakca/qmaps/actions/runs/38943539936) **success** (lint, vérification TypeScript, tests, build, Go/No-Go). Commits intermédiaires `ea52a8e2`, `b85c82ca` et `e553857f` : CI réussies.
- **GitHub main :** la révision qui contient cette note peut être lue à `refs/heads/main`. Les modifications de cette session sont détaillées dans les sections suivantes.
- **Suivi incident/prod :** issue [#6](https://github.com/takatakca/qmaps/issues/6), commentaire du 16 octobre ajouté (ID 6221569998). Projet Supabase QMAPS encore inaccessible ; DNS `qmaps.ca` et `qmaps-release.json` non résolus ; workflow SSH `skipped`, aucun déploiement réel.
- **Prochaine action exacte :** confirmer la CI de la mise à jour documentaire, puis lorsque l'accès à QMAPS existant est fourni, sauvegarder et appliquer les migrations manquantes dont `20261016180000_private_business_category_visibility.sql`, déployer les fonctions, vérifier RLS sur différents comptes et preuve de release SHA sur HTTPS.

## Reprise du 16 octobre 2026 — confidentialité des catégories
- **Dernière tâche codée :** migration `supabase/migrations/20261016180000_private_business_category_visibility.sql` retirant la politique `business_categories` SELECT publiquement ouverte et la remplaçant par un filtre fiches actives OU propriétaire OU administrateur. Aucune donnée existante modifiée, politique `FOR ALL` du propriétaire conservée.
- **Test de contrat :** `src/test/privateBusinessCategoryVisibility.test.ts`; valider CI puis, sur **vrai projet Supabase QMAPS**, exécuter des lectures en anonyme, propriétaire de brouillon, autre commerçant et admin pour vérifier les droits.
- **Déploiement base :** non effectué, connexion QMAPS `ldvkebjfuldnemfdoted` refusée. Appliquer seulement après sauvegarde/état des migrations et tests.
- **Relève/commit :** lire HEAD GitHub, le SHA propre du commit ne peut pas figurer dans ce fichier. Les nouvelles actions sont documentées dans `docs/TASK_QUEUE.md`.

## Reprise du 16 octobre 2026 — recherche et création fiable de commerces
- **Livraison :** `src/pages/AddBusiness.tsx` invalide les réponses de recherche obsolètes, montre les erreurs et l'état de chargement, évite la promesse de proximité non géolocalisée ; formulaire de création protégé par verrou immédiat anti-double clic et `try/catch/finally`. Statut de propriété non vérifiée sauvegardé explicitement.
- **Tests :** `src/test/addBusinessReliability.test.ts` plus les précédents tests de saisie. Les étapes en production restent à tester.
- **Dernier SHA :** voir `refs/heads/main`, parents documentés à la section suivante. **Production non vérifiée** (QMAPS Supabase inaccessible, hébergement réel inconnu).
- **Prochaine action :** contrôler CI, compléter les travaux non bloqués, puis recette réelle QMAPS avec une recherche rapide et deux soumissions consécutives.

## Reprise du 16 octobre 2026 — cohérence des brouillons commerçants
- **Dépôt :** `takatakca/qmaps`, branche `main`. Base inspectée : `8ed5f49dcdb73f042abf8425728b15582e559280` (CI 38805071219 réussie), aucun PR ouvert.
- **Dernière tâche terminée en code :** les modifications faites après récupération d'un brouillon commerçant sont persistées sur la fiche **non active, appartenant à l'utilisateur**, avant passage à l'étape photo. La liste des catégories est maintenant synchronisée intégralement (ajout, suppression des anciennes associations et relecture de contrôle).
- **Fichiers modifiés :** `src/pages/MerchantOnboarding.tsx`, `src/test/merchantDraftSaveConsistency.test.ts`, `WORKLOG.md`, `docs/AGENT_HANDOFF.md`, `docs/TASK_QUEUE.md` et `docs/PROJECT_STATUS.md`.
- **Dernier commit de la session :** référentiel `main` ; lire `git rev-parse HEAD` (impossible d'inscrire le SHA du commit dans son propre contenu). Parent vérifié : `8ed5f49dcdb73f042abf8425728b15582e559280`.
- **Tests :** contrôles Vitest de sauvegarde propriétaire, conservation des edits, suppression de catégories et refus de progression en cas de perte de données. Vérifier le run CI de HEAD (lint/typecheck/tests/build) avant tout lancement.
- **Blocages de production :** domaine `https://qmaps.ca/` et `/qmaps-release.json` inaccessibles depuis l'outil de vérification du 16/10; projet Supabase QMAPS `ldvkebjfuldnemfdoted` non accessible ; hébergeur réel/docroot et secrets SSH non validés. Aucun SQL ni Edge Function QMAPS déployé ici.
- **Accès nécessaires :** autorisation du projet Supabase QMAPS existant, hébergement vérifié, secrets Actions côté serveur, configuration Stripe/TakataK. Ne pas utiliser une autre base ni créer un nouveau projet payant.
- **Prochaine action exacte :** contrôler le résultat CI du dernier `main`; corriger si échec, puis tester E2E reprise brouillon modifié + désélection catégorie + reprise d'erreur sur vraie base QMAPS. Ensuite appliquer uniquement les migrations manquantes après sauvegarde sur le projet autorisé et vérifier version HTTPS du site. L'issue #6 reste ouverte.

---


## Relève de session — 15 octobre 2026 (la plus récente)
- **Dépôt :** `takatakca/qmaps`, branche `main`. **HEAD avant cette relève :** `2af6db645918c457b3972c6bed50b5c641d81290`. Pour le commit contenant cette relève, lire `refs/heads/main`.
- **Dernières tâches terminées en code :** isolation des rôles Supabase par identité active (`useAuth.tsx`), refus d'accès commerçant quand lecture/réparation de rôle échoue (`ProtectedMerchantRoute.tsx`), interruption de publication si relecture des droits échoue (`MerchantOnboarding.tsx`), suppression de la ville Montréal prédéfinie dans l'inscription et du chiffre marketing « photos +3x ».
- **Fichiers de la session :** `src/hooks/useAuth.tsx`, `src/components/ProtectedMerchantRoute.tsx`, `src/pages/MerchantOnboarding.tsx`, `src/test/authAccountIsolation.test.tsx`, `src/test/merchantRouteAuthorization.test.ts`, `src/test/merchantRealCity.test.ts`, `.github/workflows/qmaps-ssh-deploy.yml`, `.github/workflows/ci.yml`, les documents `docs/*`, `WORKLOG.md`.
- **Contrôles exécutés :** GitHub refs, logs CI et jobs ; correction de tests sans peer `@testing-library/dom`. CI auth verte [38803826151](https://github.com/takatakca/qmaps/actions/runs/38803826151) ; CI avec parse YAML verte [38804537975](https://github.com/takatakca/qmaps/actions/runs/38804537975). Les commits plus récents, dont `2af6db645918`, doivent être vérifiés séparément.
- **Erreur CI récupérée :** le YAML de publication avait un suffixe répété et une mauvaise citation de commande Ruby ; fichiers corrigés ; le workflow SSH apparaît maintenant normalement comme `QMAPS SSH deploy` et passe en `skipped`, pas en déploiement.
- **État réel du déploiement : NON VÉRIFIÉ.** `qmaps.ca` et `www` inaccessibles depuis le navigateur de vérification ; workflow SSH non activé ; projet Supabase existant `ldvkebjfuldnemfdoted` absent des cinq projets connectés ; migrations et fonctions pas exécutées sur un autre projet.
- **Accès nécessaires :** accès autorisé à ce projet Supabase, hébergement réel de qmaps.ca avec racine web dédiée et secrets Actions SSH/build ; secrets Stripe/HMAC côté serveur. Aucun secret dans les commits.
- **Tâche en cours :** confirmer la CI du dernier `main` et nettoyer d'éventuelles erreurs, puis poursuivre des travaux indépendants de la production.
- **Prochaine action exacte :** `GET refs/heads/main` → inspecter dernier run CI ; si vert, tester les fonctions Supabase sur le vrai projet dès accès, appliquer les migrations SQL manquantes après sauvegarde, puis activer la publication uniquement sur le vrai host, valider SHA `qmaps-release.json` et effectuer la recette end-to-end (deux entreprises, droits, paiements, cartes et avis). Issue [#6](https://github.com/takatakca/qmaps/issues/6) demeure ouverte.

---


## Appels à l'action — fiabilité, 15 octobre 2026
- **Dernière tâche en code :** retrait du faux éditeur CTA qui affichait un rabais, des prix et des sélections non sauvegardées. `MerchantCTA.tsx` indique explicitement l'indisponibilité de la publicité CTA personnalisée et renvoie aux informations réelles du commerce et aux campagnes sponsorisées.
- **Fichiers :** `src/pages/MerchantCTA.tsx`, `src/test/merchantCtaTruth.test.ts`, `WORKLOG.md`, `docs/AGENT_HANDOFF.md`, `docs/TASK_QUEUE.md`, `docs/PROJECT_STATUS.md`.
- **Reste à réaliser :** schéma/API de publication CTA, restrictions propriétaire, facturation et publication réelles ; ne jamais présenter l'ancien formulaire de démonstration comme une fonctionnalité accomplie.
- **CI / SHA :** consulter la référence `main` et le nouveau GitHub Actions après le push ; parent `41fb2f8c04cbecc0716d6f4c51d6930cf21559da`.
- **Déploiement réel :** aucun nouveau site publié, QMAPS Supabase inaccessible, workflow SSH toujours désactivé. Pas de secret exposé.
- **Action exacte suivante :** vérifier CI, corriger si échec, poursuivre tâches exécutables et issue #6 pour la production.



## Guest Manager — intégrité commerciale, 15 octobre 2026
- **Dernière tâche livrée en code :** suppression du formulaire qui annonçait « Demande envoyée! » sans réseau, des prix et témoignages non vérifiés et des statistiques inventées sur Guest Manager. L'écran indique que le produit n'est pas activé et propose le contact existant `/support-policy`.
- **Fichiers :** `src/pages/MerchantGuestManager.tsx`, `src/test/guestManagerIntegrity.test.ts`, `WORKLOG.md`, `docs/AGENT_HANDOFF.md`, `docs/TASK_QUEUE.md`, `docs/PROJECT_STATUS.md`, `docs/DECISIONS.md`.
- **Reste fonctionnel :** intégration d'un véritable moteur de réservations, tables, disponibilités, permissions, notification et facturation — **pas construit ni déployé**, à prévoir seulement avec exigences approuvées et accès autorisés.
- **Vérification :** test de contrat + CI GitHub sur le nouveau commit à consulter. Dernier SHA en tête de `main` (ne peut être inscrit dans le même commit).
- **Déploiement :** workflow SSH QMAPS non activé ; aucun site réel ni base QMAPS confirmés accessibles. Ne pas annoncer Guest Manager opérationnel.
- **Prochaine action :** valider GitHub CI, puis poursuivre les tâches indépendantes et les prérequis issue #6.



## Centre d'aide fonctionnel — 15 octobre 2026
- **Dernière tâche codée :** `src/pages/Support.tsx` propose désormais recherche réactive, questions/réponses accessibles et liens vers les vraies pages de facturation, avis, fiche, connexion et suppression du compte ; `/support-policy` offre le canal de contact existant, avec précision que le courriel doit être envoyé manuellement.
- **Fichiers :** `src/pages/Support.tsx`, `src/lib/supportFaq.ts`, `src/test/supportFaq.test.ts`, `WORKLOG.md`, `docs/AGENT_HANDOFF.md`, `docs/TASK_QUEUE.md`.
- **Parent et version :** ce patch part de `7126d0dfc73ad63fc8ae6276ffbd3aef09be14e4`. Lire HEAD sur GitHub pour le SHA réel du dernier commit, qui ne peut être inclus dans son propre contenu.
- **Tests :** recherches avec/sans accents et contrôles des routes. CI sur le nouveau commit à vérifier.
- **Déploiement :** GitHub SSH toujours ignoré, QMAPS Supabase inaccessible, aucun résultat en ligne revendiqué.
- **Prochaine action exacte :** consulter CI sur HEAD et corriger s'il échoue ; puis reprendre les autres parcours sans boutons fictifs et la finalisation production issue #6 après accès autorisé.



## Correctifs de navigation — 15 octobre 2026
- **Dernière tâche terminée en code :** menu commerçant `/merchant?tab=reviews`, sécurité/compte `/settings`, confidentialité `/privacy`, conditions `/terms` et support `/support`. Le tableau de bord accepte un lien profond à l'onglet des avis. L'outil de planification factice est retiré et la zone d'entreprise mène au sélecteur réel.
- **Fichiers :** `MerchantMore.tsx`, `MerchantDashboard.tsx`, `src/test/merchantNavigationRoutes.test.ts`, `WORKLOG.md`, `docs/AGENT_HANDOFF.md`, `docs/TASK_QUEUE.md`.
- **Parent Git de ce travail :** `f61a32f57a277c812403ca35d4fc1b6ebde907d3`, nouveau SHA sur la référence `main`. Vérification du dernier SHA via GitHub requise.
- **CI :** vérifier job déclenché par ce commit avant de l'annoncer vert ; la première version des tests d'UI a été remplacée par des tests Vitest compatibles avec le lockfile actuel.
- **État production :** aucun déploiement vérifié ; Supabase QMAPS `ldvkebjfuldnemfdoted` inaccessible et workflow SSH `skipped`. Aucune migration appliquée par cet agent.
- **Prochaine action exacte :** corriger toute erreur CI, puis effectuer les tests de navigation deux entreprises lorsque la cible réelle et les accès sont confirmés. Issue #6 maintenue ouverte.



## Correction de pipeline — 15 octobre 2026
- Un autre agent a intégré en parallèle des changements d'authentification des rôles en `main`. **Aucun écrasement et aucun force-push.** Le nouveau `main` a été récupéré avant ce commit.
- Les deux premiers tests React ajoutés ont fait échouer TypeScript CI (`TS2305` sur `screen`, `fireEvent`, `waitFor`) car `@testing-library/dom` n'est pas résolu dans le lockfile du dépôt. Pour ne pas modifier les dépendances de production et leur lockfile à l'aveugle, les tests ont été remplacés par des contrats Vitest lisant le code réel. **Ils ne remplacent pas des essais interactifs E2E**.
- **Dernière tâche exécutée :** réparation `src/test/merchantReviewsUI.test.tsx` et `src/test/merchantSubscriptionIsolation.test.tsx`, plus relève. Les corrections d'UI, d'isolation des abonnements et d'autorisation concurrente sont conservées.
- **En cours :** vérifier lint/typecheck/tests/build GitHub Actions sur le nouveau HEAD, traiter tout échec ; production QMAPS non vérifiée.
- **Dernier SHA poussé :** lire `main` GitHub, car son SHA ne peut être contenu dans son propre commit. Parent sur lequel ce patch est fondé : `4364dada5e18cf8eb54ead626c8ae70e4675f26a`.
- **Accès requis :** projet Supabase QMAPS `ldvkebjfuldnemfdoted`, host/docroot `qmaps.ca`, secrets build/SSH, configuration Stripe. Ne jamais migrer une autre base.
- **Prochaine action :** valider CI puis travailler sur les problèmes indépendants ; vérifier l'application réelle seulement après accès à la cible et au domaine.



## Reprise 2026-10-15 — protection du déploiement
- **Tâche terminée en code :** `.github/workflows/qmaps-ssh-deploy.yml` vérifie désormais une CI `push` réussie au même SHA sur `main` avant `workflow_dispatch`. Elle refuse les cibles SSH racines ou chemins suspects et vérifie l'origine de la branche des événements.
- **Dernier commit CI réussi avant cette tâche :** `f61a32f57a277c812403ca35d4fc1b6ebde907d3`, [run 38803826151](https://github.com/takatakca/qmaps/actions/runs/38803826151) (lint, types, tests, build et GO/NOGO réussis).
- **Fichiers :** workflow SSH, `src/test/deploymentPipeline.test.ts`, `WORKLOG.md` et les documents de relève.
- **Statut de production :** déploiement **non autorisé** (`QMAPS_DEPLOY_ENABLED` pas à `true`), aucune version HTTPS vérifiée, projet Supabase QMAPS encore inaccessible. Conserver l'issue #6.
- **Prochaine action :** vérifier CI sur le SHA du présent commit, ne publier qu'après identification effective du host/docroot `qmaps.ca`, puis comparer `qmaps-release.json` au SHA.

## Reprise 2026-10-15 — garde-fous Auth
- **Dernier HEAD avant intervention :** `f7431787076273bdc49801644baf96653a3ee0b4`, à vérifier en CI ; conserver les nouveaux travaux sur les avis commerçants déjà poussés par l'autre agent.
- **Dernière tâche terminée en code :** `useAuth` empêche un rôle `admin/merchant` chargé pour l'ancien compte d'être accordé au nouveau. La route commerçant exige une vérification réelle de l'upsert et offre une reprise visible en cas d'erreur ; l'onboarding ne publie pas si `refreshRoles()` échoue.
- **Fichiers changés :** `src/hooks/useAuth.tsx`, `src/components/ProtectedMerchantRoute.tsx`, `src/pages/MerchantOnboarding.tsx`, `src/test/authAccountIsolation.test.tsx`, `src/test/merchantRouteAuthorization.test.ts`, `WORKLOG.md`, `docs/AGENT_HANDOFF.md`, `docs/TASK_QUEUE.md`, `docs/DECISIONS.md`.
- **Dernier commit poussé :** lire `refs/heads/main` ; un SHA ne peut pas être enregistré dans son propre commit. Parent connu `f7431787076273bdc49801644baf96653a3ee0b4`.
- **Contrôles :** nouveau run CI à vérifier ; précédemment CI du code 4f17f1d réussie. Aucun test SQL de production.
- **Déploiement réel :** non vérifié, workflow SSH ignoré ; projet Supabase `ldvkebjfuldnemfdoted` inaccessible à l'app connectée. Hébergement réel/DNS/docroot de `qmaps.ca` non confirmés.
- **Accès nécessaires :** projet Supabase QMAPS existant, paramètres réels de l'hébergeur et secrets GitHub/Edge ; ne pas exposer les secrets.
- **Prochaine action exacte :** vérifier CI puis corriger si échec. Ensuite tests réels de comptes distincts et migration des SQL QMAPS uniquement une fois accès autorisé. Revalider les liens de déploiement et le SHA sur HTTPS avant déclaration de production.
---


## Reprise du 2026-10-15 — facturation fiable et isolation
- **Dernière tâche codée :** `useMerchantSubscription` isole le résultat par `businessId` et annule les réponses obsolètes. Retourne `error`, affiché dans `MerchantBilling` et `MerchantBillingPlans`. Pas de Checkout tant que l'abonnement n'est pas confirmé ou qu'une lecture a échoué.
- **Autres correctifs :** suppression des montants fictifs « Aucun — 0,00 $ » et date « 1 avr. 2026 » ; lien « Ouvrir l'application » activé ; les événements de facturation périmés ou en erreur ne sont plus présentés comme inexistants.
- **Fichiers :** `src/hooks/useMerchantSubscription.ts`, `src/pages/MerchantBilling.tsx`, `src/pages/MerchantBillingPlans.tsx`, `src/test/merchantSubscriptionIsolation.test.tsx`, ainsi que fichiers standards `WORKLOG.md` et `docs/*`.
- **Tests :** tests React de changement d'entreprise, erreurs Supabase, effacement de la souscription ; exécution CI sur le commit courant à vérifier.
- **Déploiement :** non effectué ; vrai compte QMAPS Supabase et hébergement non accessibles. Préserver les migrations et les secrets existants sans les copier dans Git.
- **Suite exacte :** consulter GitHub Actions sur HEAD, corriger toute panne, puis traiter les autres défauts UI vérifiables. Vérifier Stripe en environnement autorisé lorsque le projet QMAPS est connecté.

## Reprise du 2026-10-15 — avis commerçants
- **Dernier HEAD validé avant changement :** `4f17f1dba650eb419441e5c719d816bf8e631c6b`, GitHub CI [38624845077](https://github.com/takatakca/qmaps/actions/runs/38624845077) **success**, déploiement SSH **skipped**.
- **Dernière tâche codée :** suppression des faux avis « recommandés/non recommandés » et des boutons sans action dans `MerchantReviews.tsx`, remplacement par un état vide exact et un lien vers `/merchant/business-info`. Ajout de `src/test/merchantReviewsUI.test.tsx` (rendu React, navigation, soumission Edge Function).
- **État en cours :** vérifier CI sur le nouveau SHA, puis reprendre la fiabilité de facturation multi-entreprises.
- **Fichiers modifiés :** `src/components/merchant/MerchantReviews.tsx`, `src/test/merchantReviewsUI.test.tsx`, `WORKLOG.md`, `docs/AGENT_HANDOFF.md`, `docs/TASK_QUEUE.md`, `docs/PROJECT_STATUS.md`, `docs/DECISIONS.md`.
- **Dernier commit :** HEAD de `main` ; lire `git rev-parse HEAD` ou GitHub Git Ref (impossible d'indiquer son propre SHA dans le même commit).
- **Vérifications :** GitHub ref `main`, CI runs, zéro PR ouverte, lecture des écrans et du code de réponse aux avis. Le test d'interface sera exécuté par CI sur ce commit.
- **Déploiement :** aucune preuve de nouvelle version en ligne ; déploiement SSH toujours désactivé, projet Supabase `ldvkebjfuldnemfdoted` non accessible. Aucun secret exposé.
- **Accès nécessaires :** autorisation au vrai projet Supabase QMAPS, hébergement réel `qmaps.ca` et web root, secrets build/SSH et Edge Functions via configuration sécurisée.
- **Prochaine action exacte :** si CI échoue, lire logs et corriger ; sinon continuer l'intégrité des chargements Stripe/abonnements par commerce ; après accès externes, vérifier SQL/Stripe et empreinte HTTPS, puis fermer issue #6 uniquement sur preuve.



## Point de reprise faisant autorité — 14 octobre 2026
**Dépôt :** `takatakca/qmaps`, branche `main`. **Dernier commit de code vérifié poussé par l'agent :** `328d8918a8cf6dccb249425628d5411d128b3f6e`. Pour le SHA du présent fichier de relève, lire la référence `refs/heads/main` (impossible d'inscrire son propre SHA dans son contenu).

**Dernière tâche terminée en code :** récupération des inscriptions commerçantes incomplètes : reprise de fiche `is_active=false`, restauration des catégories, validation des écritures de catégories, et contrôle du rôle `merchant` avant de rendre la fiche publique. Tests dans `src/test/merchantDraftRecovery.test.ts` et `src/test/merchantPublishEntitlement.test.ts`.

**Tâche en cours :** vérifier le run CI du SHA `328d8918` sur https://github.com/takatakca/qmaps/actions/runs/38624571461 ; si échec, lire les jobs/logs et corriger, puis continuer les P0 indépendantes de la production.

**Fichiers de la reprise :** `src/pages/MerchantOnboarding.tsx`, `src/pages/MerchantDashboard.tsx`, `src/pages/MerchantOptimization.tsx`, `src/hooks/useSponsoredCampaigns.ts`, `src/lib/reviewsWithAuthors.ts`, `src/lib/merchantSelection.ts`, les écrans marchands secondaires, les tests `src/test/`, les deux nouvelles migrations `supabase/migrations/20261014230000_*.sql` et `20261014231000_*.sql`, la relève et `WORKLOG.md`.

**Vérifications effectuées :** lecture des consignes, du journal et des issues/PR sur GitHub ; lecture des migrations RLS, comparaison des politiques SQL et du code des interfaces, commits en `main` sans force-push ; CI vertes jusqu'à `f774e0af` (run 38624432519), nouveau run lancé sur le dernier code. Supabase `list_projects` et `get_project(ldvkebjfuldnemfdoted)` : le projet n'est pas accessible. Vérification `https://qmaps.ca` et `www` via outils web : inaccessible depuis les outils disponibles. **Aucun test SQL en production ni déploiement d'Edge Functions exécuté.**

**Problèmes et accès requis :** accès autorisé au projet QMAPS `ldvkebjfuldnemfdoted`, hébergeur exact de `qmaps.ca` avec DNS/SSL vérifiables, web root dédié, secrets Actions SSH/build, secrets serveur Stripe/HMAC/JWT sur le bon projet. Aucune valeur secrète à committer.

**Statut de déploiement :** production non vérifiée ; workflow QMAPS SSH volontairement désactivé (`QMAPS_DEPLOY_ENABLED` pas configurée à `true`) ; dernières exécutions `skipped`.

**Prochaine action exacte :** (1) vérifier CI sur dernier commit `main`, corriger si rouge ; (2) avec accès au vrai Supabase QMAPS, contrôler backup/historique des migrations puis appliquer uniquement les SQL manquantes dans l'ordre et déployer les Edge Functions ; (3) identifier le vrai host/web root `qmaps.ca` et installer les secrets Actions ; (4) activer workflow seulement sur la cible vérifiée, confirmer `/qmaps-release.json` égale au SHA et effectuer la recette deux entreprises / Stripe / cartes / avis. Consigner les résultats dans `docs/DEPLOYMENT.md` et fermer issue #6 uniquement après preuves.

---
Les entrées historiques ci-dessous sont conservées pour permettre aux prochains agents de suivre l'origine des choix.


**Mis à jour :** 2026-10-14 | Dépôt `takatakca/qmaps` | branche `main`.

## Relève — droit d'accès à une fiche reprise (2026-10-14)
- **Correction de suivi :** la dernière publication vérifie également la création du rôle `merchant` côté Supabase, pour les brouillons récupérés où une ancienne tentative a pu échouer ; elle actualise les rôles avant `is_active=true`.
- Fichiers : `MerchantOnboarding.tsx`, `src/test/merchantPublishEntitlement.test.ts`, `WORKLOG.md`, `docs/AGENT_HANDOFF.md`.
- CI à confirmer ; test E2E du rôle QMAPS toujours bloqué par l'accès Supabase réel.

## Relève — inscription commerçant résiliente (2026-10-14)
- Une fiche sauvegardée avec `is_active=false` n'entraîne plus une redirection vers une nouvelle inscription : l'onboarding reprend son brouillon, ses renseignements et catégories ; une catégorie manquante renvoie à l'étape de sélection.
- Écriture des catégories via `upsert` idempotent contrôlé ; impossible de publier tant qu'aucune catégorie n'est effectivement liée. Les échecs de création du rôle `merchant` sont signalés ; brouillon privé conservé pour reprise.
- **Fichiers :** `src/pages/MerchantOnboarding.tsx`, `src/test/merchantDraftRecovery.test.ts`, `WORKLOG.md`, `docs/AGENT_HANDOFF.md`, `docs/TASK_QUEUE.md`.
- **Prochaine vérification :** CI puis essais E2E sur QMAPS (brouillon existant, échec d'enregistrement des catégories, récupération après rafraîchissement, finalisation). Supabase QMAPS inaccessible pour ce test.

## Relève — avis commerçants fiables (2026-10-14)
- **Dernière tâche codée :** `src/lib/reviewsWithAuthors.ts` propage désormais les vraies erreurs Supabase (avis/profils). `MerchantDashboard` cesse de tourner indéfiniment en cas d'erreur et offre « Réessayer » sans afficher zéro avis fictif. L'aperçu ne reçoit pas les avis d'une entreprise antérieure pendant le changement de sélection.
- **Fichiers :** helper, dashboard, `src/test/merchantReviewLoading.test.ts`, `WORKLOG.md` et documents d'état.
- **Reste :** CI, test de panne Supabase et essais d'isolation multi-entreprises dans QMAPS réel. Projet Supabase QMAPS non accessible, hébergement non confirmé.

## Relève — lecture sécurisée des campagnes (2026-10-14)
- `useSponsoredCampaigns` contrôle la génération de requête et l'identifiant de commerce effectivement chargé ; les données d'une entreprise précédente ne sont pas exposées lors d'un changement de sélection.
- Les erreurs Supabase sont maintenant distinctes de « aucune campagne » dans `MerchantOptimization.tsx`, avec bouton Réessayer.
- Fichiers : `src/hooks/useSponsoredCampaigns.ts`, `src/pages/MerchantOptimization.tsx`, `src/test/sponsoredCampaignIsolation.test.ts`, `WORKLOG.md`, `docs/AGENT_HANDOFF.md`, `docs/TASK_QUEUE.md`.
- Prochaine vérification : CI sur le commit courant ; ensuite E2E deux commerçants et deux entreprises sur le véritable projet Supabase QMAPS. Aucune migration ni publication en ligne exécutée.

## Relève — tableau publicitaire ancré sur les données réelles (2026-10-14)
- **Dernière tâche codée :** remplacement de l'ancien simulateur sans backend de `MerchantOptimization.tsx` par un panneau affichant les campagnes réellement retournées par `useSponsoredCampaigns` pour le commerce appartenant à l'utilisateur. Les statuts et budgets proviennent de Supabase, sans clics/leads fabriqués.
- **Fichiers :** `src/pages/MerchantOptimization.tsx`, `src/test/merchantAdvertisingTruth.test.ts`, `WORKLOG.md`, `docs/AGENT_HANDOFF.md`, `docs/TASK_QUEUE.md`.
- **Actions réelles :** `/merchant/sponsored` pour brouillons/validation, `/merchant/analytics` pour statistiques, `/merchant/billing/plans` pour abonnements.
- **Prochain test :** CI de ce commit et test manuel sur le projet QMAPS d'un commerçant possédant des campagnes ; ne pas affirmer de publication publicitaire tant que la diffusion n'est pas prouvée.
- **Production :** non vérifiée ; connexion à Supabase QMAPS et hébergeur manquants.

## Relève — fin de propagation multi-entreprise (2026-10-14)
- **Dernière tâche codée :** contexte de commerce actif étendu à `MerchantInbox`, `MerchantMessages`, `MerchantMore`, `MerchantOptimization`, `MerchantServiceSetup`, `MerchantSponsored`.
- **Fichiers modifiés :** les six pages, `src/test/merchantRemainingSelection.test.ts`, `WORKLOG.md` et docs `AGENT_HANDOFF.md` / `TASK_QUEUE.md`.
- Le commerce mémorisé n'est jamais considéré comme preuve d'autorisation : toutes les pages continuent à filtrer `owner_user_id` sur Supabase.
- **Contrôles :** test de contrat Vitest à exécuter en CI ; tests bout en bout sur deux comptes et plusieurs entreprises à réaliser dans le bon projet QMAPS.
- **Statut réel du déploiement :** SSH toujours désactivé, Supabase QMAPS inaccessible, production non vérifiée.
- **Prochaine action :** surveiller la CI de `main`, puis mettre à jour issue #6 et continuer les corrections hors production.

## Relève — choix multi-entreprise sur les écrans secondaires (2026-10-14)
- **Code poussé :** persistance `sessionStorage` du seul identifiant de commerce, isolé par propriétaire connecté. Chaque écran lit ensuite uniquement les entreprises retournées par Supabase avec `owner_user_id = user.id`, et ignore un identifiant mémorisé absent de cette liste. Le stockage local ne tient jamais lieu de permission.
- **Écrans modifiés :** dashboard, informations, photos, menu, publicités, facturation, forfaits Stripe, marketplace, accueil commerçant, analytics. Helper `src/lib/merchantSelection.ts`, test `src/test/merchantSelectionAcrossPages.test.ts`.
- **Vérifications restantes :** CI du nouveau commit puis E2E avec au moins deux entreprises sur le bon projet QMAPS (changer commerce → photos/menu/analytics/Stripe ; déconnexion/reconnexion autre compte → aucun accès croisé).
- **Statut de production :** accès projet Supabase QMAPS manquant, SSH non activé, donc aucun déploiement confirmé.

## Relève — sécurisation des avis publics (2026-10-14)
- **Dernière tâche codée :** migration `supabase/migrations/20261014231000_guard_review_moderation_integrity.sql` et test `src/test/reviewModerationIntegrity.test.ts`. Les clients ne peuvent plus, après application de la migration, changer librement `moderation_status`, champs de dissimulation, compteurs `useful/funny/cool` ni `reviews.user_id/business_id` ; la modification de texte/note demeure possible.
- **Fichiers concernés :** migration, test, `WORKLOG.md` et documents standard `docs/AGENT_HANDOFF.md`, `TASK_QUEUE.md`, `DEPLOYMENT.md`, `DECISIONS.md`, `PROJECT_STATUS.md`.
- **État réel :** code commité, déploiement DB non exécuté faute d'accès au projet Supabase QMAPS. Tester RLS avec deux comptes, plus l'admin et le service_role dans l'environnement QMAPS seulement.
- **Prochaines étapes :** surveiller la CI de ce nouveau commit ; si rouge, lire les logs et corriger ; ensuite reprendre les tâches indépendantes en attente.

## Relève — nouvelle reprise sécurisation (2026-10-14)
- Source `main` avant intervention : `4b7f56584d90eea52493d0ab5fa6ea699348e544` ; CI principale vérifiée réussie (run 38616348049), workflow SSH `skipped`.
- **Tâche codée :** fermeture du contournement de `businesses.is_claimed`, `avg_rating` et `reviews_count` par les propriétaires, pour INSERT et UPDATE. Migration `supabase/migrations/20261014230000_protect_business_verification_and_rating_integrity.sql` ; tests `src/test/businessTrustIntegrity.test.ts`.
- **Fichiers modifiés :** les deux fichiers précédents, `WORKLOG.md`, `docs/AGENT_HANDOFF.md`, `docs/TASK_QUEUE.md`, `docs/DECISIONS.md`, `docs/DEPLOYMENT.md`.
- **Tâche en cours :** validation de la CI déclenchée par ce commit, puis prochain problème indépendant de l'accès Supabase.
- **Dernier commit de la reprise :** lire `main` sur GitHub ou `git rev-parse HEAD`; son SHA ne peut pas être écrit dans son propre contenu. Parent vérifié `4b7f56584d90eea52493d0ab5fa6ea699348e544`.
- **Commandes/vérifications :** GitHub GET ref/main, PR/issues/workflow runs, lecture des migrations RLS, comparaison aux écritures dans les écrans admin ; Supabase list_projects/get_project : le projet `ldvkebjfuldnemfdoted` demeure inaccessible. Essais réseau DNS/CURL : `qmaps.ca` non résolu depuis l'environnement disponible.
- **Déploiement réel :** **aucun nouveau déploiement vérifié**. SSH volontairement désactivé ; migrations et Edge Functions non appliquées/confirmées.
- **Accès nécessaires :** compte autorisé sur le projet Supabase QMAPS, véritable hébergeur/web root de `qmaps.ca`, secrets de déploiement GitHub (jamais dans Git).
- **Action exacte suivante :** vérifier CI sur `main`, puis sauvegarder et appliquer la migration sur QMAPS uniquement après accès. Tester compte marchand non admin (échec UPDATE is_claimed/ratings), admin (succès), et calcul des notes via reviews (succès).
- Suivi [issue #6](https://github.com/takatakca/qmaps/issues/6).

## Dernière tâche terminée
Implémentation de la sélection multi-entreprises dans `src/pages/MerchantDashboard.tsx`, choix déterministe d'une entreprise appartenant à l'utilisateur et protection contre des réponses asynchrones d'avis périmées. Création des documents de suivi permanents.

## Tâche supplémentaire terminée en code
Nouvelle migration `supabase/migrations/20261014210000_guard_inserts_and_business_owner_assignment.sql` : gardes INSERT pour les champs propriétaires des avis et liens TAKATAK ; blocage d'attribution d'une fiche à un autre compte. Ajustement de l'interface pour ne **jamais** afficher les avis de l'entreprise précédente pendant un changement. Migration NON appliquée dans la base réelle.

## Contrôle de version en production ajouté
`.github/workflows/qmaps-ssh-deploy.yml` compare désormais la révision validée au dernier `main`, produit un manifeste `qmaps-release.json` et en vérifie le SHA exact sur le domaine après transfert. Le workflow n'a pas été activé sur un serveur réel.

## Qualité produit — affichage honnête
Le tableau de bord commerçant utilise désormais `hours_json` et `hours` comme sources d'horaires, n'affiche plus de promotions ou badges inventés, et relie les boutons de téléphone/photos à des actions fonctionnelles. Voir `src/test/merchantOverviewTruth.test.ts`.

## Création de commerce — correction
Le tableau de bord n'insère plus automatiquement une fiche au nom « Mon entreprise » et à l'adresse fictive « Montréal, QC ». Le bouton utilise le formulaire `/add-business`, déjà existant. Le formulaire renvoie un propriétaire connecté vers `/merchant` après enregistrement. Test : `src/test/merchantBusinessCreation.test.ts`.

## Onboarding et géolocalisation
L'onboarding utilise désormais `is_claimed: false`, conforme à la politique RLS du 16 mai 2026. Migration `supabase/migrations/20261014220000_nullable_business_coordinates_no_fallback.sql` : coordonnées nullable sans latitude/longitude Montréal par défaut, et trigger géographique effaçant une localisation lorsque les coordonnées sont absentes. Aucun backfill des anciennes fiches. Types Supabase frontend synchronisés manuellement tant que l'accès au projet réel manque. Vérifier la migration et régénérer les types via CLI sur le vrai projet avant livraison.

## Onboarding — étape de publication sécurisée
La création du commerce dans `MerchantOnboarding.tsx` stocke une fiche avec `is_active:false` pour que l'étape photo/revue ne publie aucune fiche prématurément. La dernière étape met `is_active:true` uniquement après un UPDATE retournant l'enregistrement de ce propriétaire. En cas d'erreur, aucun faux message de succès. Test `src/test/merchantPublishFlow.test.ts`.

## Avis publics — interactions complétées
Le panneau `BusinessReviewsTab` propose maintenant un vrai filtre par note et le dépliage de texte, l'ajout de photo mène à `/add-photo` et exige la connexion. Les faux compteurs d'auteur et le bouton « Check in » inactif ont été supprimés. Test `src/test/publicReviewUX.test.ts`.

## Localisation des commerces ajoutés
`AddBusiness.tsx` exige désormais le nom, l'adresse et la ville du commerce. L'insertion sauvegarde la ville saisie (Québec/QC), au lieu d'accepter le défaut SQL historique Montréal ; l'option propriétaire/gestionnaire n'affirme pas une vérification automatique. Test `src/test/addBusinessCity.test.ts`.

## Contrôle strict ajouté
`package.json` expose `bun run typecheck` exécuté par le job CI avant la suite Vitest. Si le nouveau contrôle découvre des erreurs préexistantes, corriger les sources et relancer GitHub Actions jusqu'à réussite ; ne pas masquer ni retirer l'étape.

## Dernière relève et preuves (2026-10-14)
- **Dernière tâche terminée :** ajout d'un contrôle TypeScript complet à la CI, après corrections du portail multi-commerces, de l'intégrité RLS/onboarding, du filtre des avis et des garde-fous du pipeline.
- **Dernier commit de code poussé et vérifié :** `23aa06e4e38dafc8be6cf30e59eddf426cf533ac`; workflow CI réussi : https://github.com/takatakca/qmaps/actions/runs/38615907405.
- **Commit contenant ce document :** `git rev-parse HEAD` / `main` sur GitHub (un SHA Git ne peut pas être embarqué dans son propre commit).
- **Fichiers de la dernière phase :** `.github/workflows/ci.yml`, `package.json`, `src/pages/MerchantOnboarding.tsx`, `src/pages/AddBusiness.tsx`, `src/components/business/BusinessReviewsTab.tsx`, `src/integrations/supabase/types.ts`, les nouveaux tests sous `src/test/`, et les documents `docs/*`.
- **Vérification exécutée :** GitHub CI (lint/typecheck/test/launch/build/GO-NO-GO) verte sur `23aa06e4`. Deno/contrat TAKATAK vert sur précédentes modifications serveur. Aucune migration de base réelle ni test E2E de production revendiqué.
- **Problème connu :** accès manquant au Supabase QMAPS `ldvkebjfuldnemfdoted`; DNS, SSL, hébergement et web root de `qmaps.ca` non vérifiés depuis l'environnement disponible. Déploiement SSH automatiquement ignoré ; aucune preuve d'une nouvelle version en production.
- **Accès requis :** compte/projet Supabase QMAPS autorisé, SSH de l'hébergeur vérifié, GitHub secrets de build/déploiement, configuration Stripe/Maps/OAuth via coffre de secrets. Aucun secret en texte dans ce document.
- **Suivi du blocage** : [issue #6](https://github.com/takatakca/qmaps/issues/6).
- **Prochaine action exacte :** vérifier que la CI du commit de cette relève est verte ; ensuite, via l'accès autorisé QMAPS (et pas un autre projet), contrôler les migrations, appliquer celles qui manquent et déployer les fonctions. Après validation du domaine, activer le workflow SSH et vérifier `qmaps-release.json` avec son SHA exact.

## Travail en cours / prochaine tâche
Vérifier les workflows déclenchés par **ce commit** et corriger immédiatement les éventuels échecs ; ensuite relancer l'inspection de production en utilisant uniquement les accès autorisés.

## Dernier commit poussé (historique de la première reprise)
Avant cette reprise : `60fcdb8ba60559bc3986c5f9b6a9574390ce0cc5` (CI et TAKATAK checks verts). **Pour connaître le dernier commit contenant ce fichier**, exécuter `git rev-parse HEAD` ou consulter la branche `main` sur GitHub : le SHA ne peut pas être inscrit dans son propre commit.

## Fichiers concernés dans cette reprise
- `src/pages/MerchantDashboard.tsx`
- `src/lib/merchantSelection.ts`, `src/test/merchantSelection.test.ts`
- `supabase/migrations/20261014210000_guard_inserts_and_business_owner_assignment.sql`, `src/test/merchantReviewReply.test.ts`
- `docs/PROJECT_STATUS.md`, `docs/TASK_QUEUE.md`, `docs/AGENT_HANDOFF.md`, `docs/DEPLOYMENT.md`, `docs/DECISIONS.md`
- `WORKLOG.md`, `.agent/CONTINUATION.md`, `README.md`.

## Vérifications exécutées / attendues
- GitHub inspecté : `main` au SHA mentionné, zéro PR ouverte ; issue #1 active.
- Actions du dernier SHA antérieur : CI + TAKATAK contract **réussies** ; workflow SSH **skipped** (activation absente).
- `getent ahostsv4 qmaps.ca`, `curl -I https://qmaps.ca` et `www` : échec de résolution DNS depuis l'outil disponible, sans conclusion globale sur l'état du domaine.
- Les nouveaux tests multi-entreprises et builds seront exécutés via CI déclenchée au push ; noter son résultat exact et ses erreurs avant nouvelle étape.

## Blocages, accès requis, déploiement
- Connexion Supabase disponible ne donne pas accès au projet QMAPS `ldvkebjfuldnemfdoted`. Aucun déploiement ou migration Supabase vérifié.
- Hébergement cible, web root, DNS/SSL et secrets GitHub SSH non confirmés. Aucune version en ligne vérifiée.
- N'exposer aucun jeton ni clé dans le code, les logs, les issues ou la relève.

## Action exacte au redémarrage
1. Lire `AGENTS.md`, ce fichier et `WORKLOG.md`.
2. Vérifier `git rev-parse HEAD` ou l'API GitHub et la CI sur ce SHA.
3. Si la CI échoue, lire les jobs/logs, corriger, committer et pousser ; sinon vérifier le problème P0 suivant dans `TASK_QUEUE.md`.
4. Ne pas diriger des migrations vers un autre projet Supabase ; obtenir l'accès existant au projet QMAPS autorisé puis exécuter migration et vérification.
5. Confirmer l'hébergement réel avant d'activer le workflow SSH ; enregistrer l'empreinte du déploiement et mettre à jour `DEPLOYMENT.md`.

Projet non déclaré terminé tant que l'application réelle, les intégrations, les accès et la livraison ne sont pas prouvés.
