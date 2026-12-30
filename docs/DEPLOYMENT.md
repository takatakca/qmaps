# QMAPS — vérification du 15 décembre 2026

**Dernier contrôle LIVE, 02 h 22 HNE — lancement bloqué.** Les trois manifestes Web indiquent `81c40de5d8fba94d473da1023dae3329a93d195d`. Les quatre origines API indiquent `8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396`. La santé QMAPS/PostgreSQL répond 200 partout. Les quatre lectures anonymes de `owner-reviews` pour la fiche publique de référence renvoient 404 JSON « Introuvable ». Exiger 401 JSON « Connexion requise » avec `Cache-Control: private, no-store` sur les quatre origines après livraison autorisée.

**Dernier audit du code, 15 décembre — brouillon #450.** Le correctif de sauvegarde `55932cf5` ajoute les demandes des visiteurs et les préférences de l’annuaire. Les deux contrôles opérateur deviennent manuels. Avant toute exécution, vérifier les règles de revue, les branches permises et la séparation des accès dans `qmaps-coolify-readonly` et `qmaps-merchant-qa-readonly`. La déclaration YAML seule ne garantit aucune protection. Utiliser uniquement des accès existants autorisés et dédiés. Sans eux, le contrôle échoue. La commande manuelle dépend de la présence du workflow sur la branche par défaut.

Le journal Drive est de nouveau lisible. Le navigateur connecté reste indisponible. Vérifier d’abord la ressource Coolify réelle, les volumes et le registre des migrations, puis obtenir le SHA-256 et la table des matières d’une archive sans purge et prouver sa restauration isolée. Attendre l’autorisation de livraison. Les observations qui suivent sont historiques.

## Fleet supervisor pass — 14 December 2026, 19:45–19:57 HNE

**Verdict: NO-GO — QMAPS is not certified 100% LIVE.** This addendum records final CI on the previously pending exact HEAD and a fresh read-only probe retry.

### Exact-head CI final
- PR #450 HEAD `e9d121b09dcffcc92dddb63ef5837666215a45f6`: CI #49423472277 (`lint-test-build`) SUCCESS; PostgreSQL/API #49423472128 (`standalone`, `upgrade-rollback`) SUCCESS; merchant/guest #49423472062 (`verify`, `full-stack`) SUCCESS. **3/3 workflows, 5/5 jobs SUCCESS.**
- PR #453 HEAD `41f5636922d525777e97a6d62fa124f63f125d1d` remains OPEN/DRAFT/unmerged; its previously exact-head set remains 3/3 workflows and 5/5 jobs SUCCESS.
- PR #450 remains OPEN/DRAFT/unmerged. CI validates code/test environments, not production API convergence.

### Fresh public LIVE retry
- Read-only retry of GitHub Action [#49423468390](https://github.com/takatakca/qmaps/actions/runs/49423468390), latest attempt completed at **2026-12-14 19:56:58 HNE** (2026-12-15 00:56:58 UTC), checked out current PR #450 HEAD `e9d121b`.
- Web manifests at `qmaps.ca` and `www.qmaps.ca`: **2/2** SHA `81c40de5d8fba94d473da1023dae3329a93d195d`.
- API releases on `qmaps.ca`, `www.qmaps.ca`, `qmaps.takatak.ca`, `api.qmaps.ca`: **4/4** SHA `8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396`. Health, directory/me and selected directory results pass; sampled pages/assets pass.
- Anonymous `owner-reviews`: **4/4 HTTP 404 application/json**, expected **401 JSON**. Probe fails intentionally at this gate.
- Main remains `f1e50b93e54a03ca44bc07d1c3faf3718fade740`; fresh GitHub compare from API LIVE to main = **275 commits ahead / 0 behind**.

### Coolify and Drive access
- Latest available metadata-only read-only workflow [#49423468469](https://github.com/takatakca/qmaps/actions/runs/49423468469), 18:51:38 HNE: DNS/TLS/connect works; Coolify `/api/v1/health` HTTP 200; anonymous GET project, environment and application HTTP 401 each; no pre-existing API token; no pre-existing merchant QA sessions.
- Browser read-only tab inspection retried at approximately 19:56 HNE and failed before exposing any tabs: `Browser access requires the originating browser context. Open ChatGPT in the browser with the connected extension and try again.` No already-authenticated Coolify browser context is accessible here; no sign-in was attempted.
- Google Drive rechecked: `DISABLED_BY_ADMIN`, `NOT_AVAILABLE`, `installed=false`; permission status `not_installed`. No Drive notes could be read or updated.

### Next priority / safety
Require an already-authenticated originating Coolify browser context or an already-existing authorized token, and administrator restoration of Drive access. Only then inspect existing QMAPS deployment metadata and continue with schema registry, non-pruned backup SHA-256/TOC and isolated restore proof. No merge, redeploy, migration, production SQL, secret access/change, new token/account/session, purchase, reset, login/logout, email or external send occurred. Keep NO-GO until API release converges and all four owner-review endpoints return the expected 401 JSON.

## Fleet supervisor revalidation — 14 December 2026, 18:49–18:51 HNE

**Verdict: NO-GO — QMAPS is not certified 100% LIVE.** This addendum records a fresh read-only public retry and exact-head CI readbacks. It does not authorize a merge, redeploy, migration or production database access.

### Fresh public LIVE probe
- GitHub Action [#49413175576](https://github.com/takatakca/qmaps/actions/runs/49413175576), retry attempt 2, checked out probe commit `d9f59913c87da70e228ebdabb3e90b6443301a37` and completed at 23:50:31 UTC (18:50:31 HNE).
- Web `/qmaps-release.json`: `qmaps.ca` + `www.qmaps.ca` = **2/2** expected SHA `81c40de5d8fba94d473da1023dae3329a93d195d`.
- API `/api/v1/release` or `/v1/release`: `qmaps.ca`, `www.qmaps.ca`, `qmaps.takatak.ca`, `api.qmaps.ca` = **4/4** expected SHA `8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396`. Health, directory/me and selected public page/asset checks passed.
- Anonymous `owner-reviews`: **4/4 HTTP 404 application/json**, expected **401 JSON**. The route gate failed as designed; this is the active public API blocker. The API release remains stale relative to main `f1e50b93e54a03ca44bc07d1c3faf3718fade740`.

### Exact-head CI
- `main` SHA `f1e50b93e54a03ca44bc07d1c3faf3718fade740`: runs #49060069379 (CI), #49060069435 (PostgreSQL/API), #49060069419 (merchant/guest) — **3/3 workflows, 5/5 jobs SUCCESS**.
- PR #450 SHA `482dd3e1128e6d129ba4c7fd789b0aa4b3f7619e`: runs #49413783491, #49413783374, #49413783346 — **3/3 workflows, 5/5 jobs SUCCESS**.
- PR #453 SHA `41f5636922d525777e97a6d62fa124f63f125d1d`: runs #49296063680, #49296063592, #49296063541 — **3/3 workflows, 5/5 jobs SUCCESS**.
- PR #450 and #453 remain OPEN/DRAFT, unmerged. Green CI proves isolated build/test coverage only, not production convergence.

### Coolify / Drive access recheck
- Coolify metadata GET-only run [#49413772941](https://github.com/takatakca/qmaps/actions/runs/49413772941), exact candidate `482dd3e`: DNS A lookup and TLS/connect succeeded; `GET /api/v1/health` returned HTTP 200. Anonymous GETs for the QMAPS project, environment and application each returned HTTP 401. Existing API token availability = `false`; pre-existing merchant QA sessions = `false`. The workflow completed successfully but authenticated metadata was not read.
- Google Drive remains `DISABLED_BY_ADMIN`, `NOT_AVAILABLE`, `installed=false`; app-permission inspection reports `not_installed`. No Drive reads or writes were possible in this pass.

### Safety / next priority
No token, account or session was created. No authenticated login/logout, production SQL, backup, migration, merge, redeploy, secret access/change, purchase, reset, email or external send occurred. Next priority is owner/admin restoration of access to an already-authenticated Coolify context or an existing approved token and restoration of Drive availability. After access, first read only the existing QMAPS deployment metadata; continue to keep the public route gate NO-GO until API release convergence is independently demonstrated on all four origins.


# Fleet supervisor — état de vérification QMAPS — 14 décembre 2026, 17 h 48 min 49 s HNE

**Verdict : NO-GO — la production n'est pas certifiée à 100 %.** Notes relues : `AGENTS.md`, `WORKLOG.md`, ce runbook, `docs/registre-migrations-et-sauvegarde.md`, PR #450/#453 et issue #17.

## Production LIVE — probe frais de cette passe
Le workflow GET-only [#49412646109](https://github.com/takatakca/qmaps/actions/runs/49412646109), exécuté sur le HEAD documentaire `c0d17afaa1b96907ae3af79e4438ca1dda824803` le 14 décembre à 22:48:49 UTC (17:48:49 HNE), a relu les routes avant et après la suite :
- Web manifests `qmaps.ca` et `www.qmaps.ca` : **2/2** conformes à `81c40de5d8fba94d473da1023dae3329a93d195d`; routes racine, compte, historique, marchand, gestion invités, administration et bundles JS contrôlés sont accessibles.
- API release : **4/4 origines** conformes à `8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396` avant et après les contrôles; health 4/4 et routes/données publiques de répertoire testées OK.
- `owner-reviews` : **HTTP 404 JSON sur 4/4 origines**, au lieu du `401 JSON` attendu pour une requête anonyme. Ce test fait échouer volontairement le workflow (exit 1). Le handler `ownerReviewsRoute` existe sur `main` mais pas dans l'API servie. `main` demeure `f1e50b93e54a03ca44bc07d1c3faf3718fade740`.

## Coolify et Google Drive
Le contrôle GET-only [#49412646121](https://github.com/takatakca/qmaps/actions/runs/49412646121) a trouvé DNS et TLS fonctionnels, `GET /api/v1/health` HTTP **200** (DNS 0,062 s, TCP 0,083 s, TLS 0,108 s, premier octet 0,257 s). Les trois endpoints administratifs appelés sans authentification répondent chacun HTTP **401** : projet, environnement et application. `coolify_existing_api_token_available=false`; `existing_merchant_qa_sessions_available=false`. L'inspection authentifiée des métadonnées n'a donc pas été réalisée.

Le Browser connecté renvoie exactement : **« Browser access requires the originating browser context. Open ChatGPT in the browser with the connected extension and try again. »** Aucun outil Coolify direct n'est disponible dans les connecteurs recherchés.

Retest Drive : `google-drive` = **`DISABLED_BY_ADMIN` / `NOT_AVAILABLE`**, `installed=false`; aucun outil Drive n'est exposé. Le rapport Phase 2 et le journal de lancement auraient été mis à jour et relus à 12:52 UTC lors de la passe précédente, mais aucune relecture ni écriture Drive n'a été possible à ce checkpoint.

## Delta GitHub depuis 12 h 41 HNE
Le dernier commentaire de l'issue #17 [#7712338250](https://github.com/takatakca/qmaps/issues/17#issuecomment-7712338250), 15 h 07 HNE, annonce des corrections frontend collections poussées sur PR #349, HEAD `43d856c6265b9d33ec45bc5a1d7012980e7c735a`. La CI exacte [#49304326717](https://github.com/takatakca/qmaps/actions/runs/49304326717), les tests PostgreSQL/API [#49304326730](https://github.com/takatakca/qmaps/actions/runs/49304326730) et marchand/invité [#49304326761](https://github.com/takatakca/qmaps/actions/runs/49304326761) sont SUCCESS : 3 workflows / 5 jobs. PR #349 est OPEN, non fusionnée, mergeable; sa description dit explicitement « Ne pas fusionner sans le oui de Matt ». Le commentaire réserve redeploy Coolify + merge #349 à un geste propriétaire. Aucun de ces gestes n'a été fait.

PR #450 : toujours OPEN/DRAFT/non fusionnée; son HEAD code précédent `a2b6f54b` avait 3/3 workflows et 5/5 jobs SUCCESS (CI #49352598874, PostgreSQL/API #49352598798, marchand/invité #49352598918). Le HEAD documentaire courant `c0d17af` a marchand/invité [#49412653183](https://github.com/takatakca/qmaps/actions/runs/49412653183) SUCCESS (2 jobs); CI [#49412653176](https://github.com/takatakca/qmaps/actions/runs/49412653176) et PostgreSQL/API [#49412653199](https://github.com/takatakca/qmaps/actions/runs/49412653199) étaient encore IN_PROGRESS au dernier relevé (aucun échec observé; lint/typecheck et upgrade-rollback déjà verts).

PR #453 : toujours OPEN/DRAFT/non fusionnée; HEAD `41f5636922d525777e97a6d62fa124f63f125d1d`; CI #49296063680, PostgreSQL/API #49296063592 et marchand/invité #49296063541 : 3/3 workflows, 5/5 jobs SUCCESS.

## Restant et interdictions
Le registre de production `qmaps_private.schema_migrations` n'a pas été lu. L'image/volume Compose réel, l'auto-deploy, le rollback, l'archive non-purgée avec SHA-256/TOC et la restauration isolée restent non prouvés. Les 59 fichiers de migration sur `main` contre 22 sur l'ancien SHA API montrent un delta de source, **pas** le nombre de migrations manquantes dans la base.

Aucun merge, redeploy, déploiement, migration, SQL de production, lecture ou écriture de secret, achat, courriel, envoi externe, reset, login ou logout n'a été exécuté. Ne pas fusionner PR #349 ou déployer l'API sans approbation Matt et sans les preuves préalables du registre/sauvegarde/restauration. Prochaine étape : rendre accessible un contexte Coolify authentifié déjà autorisé, en lecture seule; obtenir la disponibilité administrateur du connecteur Drive; puis suivre séparément les approbations nécessaires à toute mutation.

---

# Vérification LIVE actualisée — 14 décembre 2026

**Verdict : NO-GO pour une certification 100 % LIVE.** Le dernier contrôle public sur ce HEAD disponible, GitHub Actions [49351809256](https://github.com/takatakca/qmaps/actions/runs/49351809256), a été exécuté le 14 décembre à 17:46:14 UTC. Les quatre origines API servent encore le SHA `8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396`; santé et répertoires publics passent, mais `owner-reviews` renvoie HTTP `404` sur les quatre origines au lieu du refus `401` attendu. Les deux manifestes Web vérifiés servent `81c40de5d8fba94d473da1023dae3329a93d195d`; les routes et bundles contrôlés sont accessibles. Le `main` GitHub reste `f1e50b93e54a03ca44bc07d1c3faf3718fade740`, avec le handler propriétaire présent dans la source, contrairement à l’API LIVE.

Le diagnostic Coolify GET-only [49352365395](https://github.com/takatakca/qmaps/actions/runs/49352365395) confirme HTTP `200` sur `GET /api/v1/health` et une résolution DNS A pour les trois hôtes testés. Les endpoints sans authentification du projet, de l’environnement et de l’application répondent tous trois HTTP `401`; aucun jeton API Coolify existant n’est présent dans les secrets sondés. Le navigateur connecté ne fournit toujours pas le contexte d’origine requis pour l’inspection. Les sessions QA marchand préexistantes sont également absentes. La santé publique de Coolify fonctionne; les métadonnées protégées ne sont pas consultables avec les accès actuellement disponibles.

Les 59 migrations présentes sur `main` contre 22 sur la révision API LIVE montrent 37 fichiers SQL supplémentaires dans la source candidate. Cet écart de fichiers ne prouve pas que les 37 migrations manquent dans la base réelle : le registre physique `qmaps_private.schema_migrations` n’a pas été lu. Aucune sauvegarde non-purgée ni restauration isolée n’a été faite. Par prudence, ne pas déployer la source `main` ni fusionner la PR #349 avant vérification de l’état réel du Compose, du registre, de l’archive et du rollback.

Contrôles de code précédents : HEAD `51668c853a14df8e2c6045169e3a604e8f2a383c` avec CI, PostgreSQL/API et marchand/invité verts (3 workflows, 5 jobs). Sur HEAD `c5aee9eb95d56940ad53d8243b489874b956aa75`, CI [49352387226](https://github.com/takatakca/qmaps/actions/runs/49352387226) et marchand/invité [49352387061](https://github.com/takatakca/qmaps/actions/runs/49352387061) sont en cours, tandis que PostgreSQL/API [49352387059](https://github.com/takatakca/qmaps/actions/runs/49352387059) est en file d’attente au dernier relevé.

Google Drive est `DISABLED_BY_ADMIN/NOT_AVAILABLE`. Le journal de reprise antérieur indique que le rapport Phase 2 et le journal de lancement avaient été mis à jour et relus à 12:52 UTC; aucun nouvel addendum Drive n’a pu être écrit. Prochaine étape sûre : restaurer l’accès de lecture aux métadonnées de la ressource Coolify, lire le registre physique sous autorisation distincte, vérifier une sauvegarde non-purgée par restauration isolée, puis seulement livrer l’API et relancer les contrôles LIVE.
---

---

## État de livraison vérifié — 6 décembre 2026

**Reçu de 19:29:39–19:29:46 UTC :** trois manifestes web `200` sur `107485a1c57d08526eb2fdeda6958a30d523e11d`, API directe toujours `90e04de5c65450e5f9e55c6f43a79d50001c76dc`. L’index/module web est inchangé. La présence du code Node dans GitHub ne signifie pas qu’il est dans l’image API actuellement exécutée.

**Candidat API après #297 :** `107485a1c57d08526eb2fdeda6958a30d523e11d` inclut le port Stripe et 022. Ses quatre gates CI ont réussi avant fusion, avec migration sur PostgreSQL jetable, recette HTTP et retour à l’ancienne image. Cela ne prouve ni l’application de 021/022 dans la base publique, ni une livraison API, ni une configuration fournisseur. Conserver Stripe désactivé par défaut lors du prochain inventaire; la recette authentique est réservée à la préproduction isolée. Les écrans et URL de retour Classic restent à migrer. [Contrat et limites](stripe-independent-api.md).

Complément de publication : PR #295/#296 fusionnées, trois manifestes web sur `d94b357da028c876725425004eafaa0005781d34` à 19:02 UTC; API toujours `90e04de`. Le [port Stripe indépendant](stripe-independent-api.md) ajoute la migration 022, les routes Node et des variables vides par défaut. Cette préparation doit être incluse dans l’inventaire du prochain candidat API, avec contrôle du registre et sauvegarde/restauration; aucune configuration Stripe ni mise à niveau SQL de production n’a été faite par cette reprise.

Signé **ChatGPT — coordination Taktak**. Le [reçu du 6 décembre](qmaps-production-verification-2026-12-06.md) fait foi pour cette reprise : web `f0ccc866` sur les trois domaines, API `90e04de`, quatre santés PostgreSQL `200`. La nouvelle route `/places/{id}/billing/subscription` renvoie encore quatre `404` JSON en lecture anonyme; elle doit répondre `401` après livraison de l’API actuelle. Le registre physique des migrations n’a pas été relu aujourd’hui, et aucune migration ni publication API n’a été exécutée par cette reprise.

La cible reste la ressource Coolify Compose existante `qmaps-api-postgresql`, avec `qmaps-migrate` avant `qmaps-api`. L’accès navigateur disponible aboutit au formulaire de connexion. Le workflow SSH du SHA `f0ccc866` est `skipped` et ne publie que le frontend. Ne pas activer une autre voie ou modifier la cible pour masquer ce blocage d’accès.

Après rétablissement de l’accès opérateur : lire le registre réel, conserver l’image précédente, vérifier une sauvegarde par restauration sur une base distincte, puis livrer la révision approuvée incluant 021. Le gate actuel ajoute la route d’abonnement et attend 48 assertions. Les anciens reçus de 44 assertions restent datés du 5 décembre.

Les deux QA indépendants existants ont passé les lectures client et l’historique de revendications; les huit sessions de cette reprise sont révoquées. Les trois endpoints Stripe restent `503 provider_not_configured` à 18:36 UTC. Aucun paiement, événement fournisseur ou retrait de la pile Classic n’est démontré. Les sections ci-dessous sont historiques et ne remplacent pas ce point de situation.

## Historique — état après PR #281, 5 décembre 2026

La branche `main` est maintenant au commit signé `5072b88a9025ad088ca257f31d1422bd273b8613` après la fusion de [PR #281](https://github.com/takatakca/qmaps/pull/281). Cette PR ajoute un vérificateur du certificat AAB et des contrôles contre les bundles modifiés. Elle ne modifie pas le Web ni l'API : le reçu public #280 conserve le SHA Web `a94bff8c2fba2b3408797a52de0c80f91b1e0a36`, et l'API Node/PostgreSQL reste au SHA `90e04de5c65450e5f9e55c6f43a79d50001c76dc`, avec 44/44 contrôles en lecture seule.

Le run natif post-fusion [#49](https://github.com/takatakca/qmaps/actions/runs/47589806698) est terminé vert, mais son étape de signature a été ignorée : la clé de téléversement du propriétaire n'est pas configurée dans GitHub Actions. Les seuls artefacts sont l'APK debug et l'AAB non signé. La soumission Amazon du 26 novembre avait été refusée parce que l'APK était signé avec le certificat debug. La PR [#285](https://github.com/takatakca/qmaps/pull/285) rend la clé obligatoire sur main et produit un APK release signé pour Amazon et un AAB signé pour Play. La PR [#283](https://github.com/takatakca/qmaps/pull/283) a aussi ajouté des modes de relecture authentifiée en lecture seule des reçus de revendication approuvée; ils attendent toujours un compte QA et une référence autorisés pour leur exécution en production. Voir [la checklist native](app-store-readiness.md).

**Important — architecture.** Le Node API/PostgreSQL est indépendant pour une partie des routes, mais l'exigence propriétaire « zéro Supabase » n'est pas satisfaite. La documentation de la pile Coolify conserve GoTrue, PostgREST, Storage, Functions et Studio, et le frontend appelle encore le SDK Supabase pour Auth, les tables, les fichiers et les fonctions. Le reçu de déploiement de la journée consigne aussi `Classic — Edge` actif/sain et des comptes de test via GoTrue. Le statut exact de Storage/Studio doit être inventorié avant retrait. Les handlers Stripe sont toujours dans `supabase/functions/` et répondent `503 provider_not_configured`. Migrer ces chemins vers l'API et le stockage QMAPS avant de retirer la pile. Le projet SaaS QMAPS n'apparaît pas dans l'organisation Supabase connectée; cette absence ne prouve pas que la pile auto-hébergée a été retirée.

Voir [la file de tâches actuelle](TASK_QUEUE.md) et l'issue [#17](https://github.com/takatakca/qmaps/issues/17). Aucun paiement ni changement de production n'a été exécuté par cette reprise.

---

# QMAPS — Déploiement

## État réellement vérifié — 5 décembre 2026

| Composant | Reçu de production |
| --- | --- |
| Web | PR #275 fusionnée en `1758f5bb2663a9214260e87e1774bad9b6c86a6c` après trois CI réussies sur `625914a04c272f146634b183f78c09b1dd11cea4`. Coolify `mtvi8ffe93qevlmgkyoar1k3`, Success, Webhook, 71 s. Les trois manifestes publics répondent `200` JSON avec 1758 à 23:22 UTC. |
| API PostgreSQL indépendante | Ressource `qmaps-api-postgresql`; redéploiement autorisé déclenché par l’agent principal, déploiement `qin1uk8bknpz3pqyeu0slwdw`, Finished en 64 s, SHA `90e04de5c65450e5f9e55c6f43a79d50001c76dc`. Contrôle live : 44/44 réussis de 22:40:40.639 à 22:40:49.257 UTC, SHA stable sur les quatre origines avant/après. Lecture directe du manifeste à 23:22 UTC : `200`, même SHA. |
| Base indépendante | Dernier recensement vérifié après 3deb : 20 migrations, dernière `020-owner-description-preserve-name.sql`; registre et recensement préservés. Sauvegarde non purgée et restauration vérifiées après ce déploiement antérieur, SHA256 `707b4517cefd5e830eb5ed5396e9a5347a002585c6659c02fd2016eec642d342`. La tentative préalable à 3deb n’est pas confirmée. Le passage à 90e04 n’ajoute aucune migration; le contrôle de routes n’a pas répété le recensement SQL. |
| Classic — base de facturation | Sauvegarde préalable SHA256 `e20a528910ba9528e79b3a902658edc5af212d8f0395b9a0acd69e35033fc2a8`, restauration et répétition des six migrations réussies dans une base temporaire distincte. Application réelle réussie : 53 étapes, 47 anciennes intactes; recensement lors du déploiement de 9 fiches, 3 actives, 0 utilisateurs et aucune donnée de facturation modifiée. |
| Classic — Edge | Checkout, portail, webhook et leurs quatre helpers publiés depuis 3deb; sept empreintes vérifiées. `main/index.ts` conservé, SHA256 `dd8f64e16d1f5f3ce5375c83b8c5bded3d4a0ca95272974b459d1b40c2d7243d`. Conteneur actif/sain, `StartedAt=2026-12-05T22:25:47.925051432Z`. |
| Parcours client observés | Chrome/favoris à 07:10–07:14 UTC sur frontend `617757b8c40fef369918dd8ee2cb71385fafe5cc`; prévol HTTP authentifié 18/18 à 22:07–22:08 UTC sur API 3deb. Ces reçus concernent le client indépendant; le premier parcours propriétaire Classic ci-dessous n’a pas de SHA web épinglé. |
| Client indépendant — nouveau passage Chrome | Connexion normale, historique de revendications vide, espace personnel, Favoris vide, déconnexion puis formulaire de connexion après rechargement. SHA web non épinglé; aucune acceptation de conditions ni opération métier supplémentaire. |
| Classic — comptes et isolation | Deux identités GoTrue synthétiques créées à 22:49:03.491 UTC (`200`), connexion normale via Auth publique et identité relue, toutes deux nonadmin. Une fiche privée créée après contrôle SQL; propriétaire 1 / autre compte 0 / anonyme 0. Facturation et lectures de l’autre compte : aucune ligne. |
| Classic — premier parcours Chrome, SHA non épinglé | Offres « Gratuit / Actuel », espace QA, description modifiée et retrouvée après rechargement, facturation gratuite et historique vide. Contrôle frais à 23:05:23.483 UTC : valeur initiale exacte et coordonnées NULL restaurées; sessions normales nonadmin, rôle merchant uniquement pour le propriétaire. Isolation 1 / 0 / 0 et facturation vide reconfirmées. L’attribution antérieure à 90e04 est corrigée. |
| Classic — correctif Menu sur 1758 | Après rechargement de l’onglet marchand, une sauvegarde réelle affiche une notification. Sa fermeture naturelle donne `pointer-events: none`; le bouton Menu reçoit le clic normal et ouvre `/merchant/more`. Description initiale restaurée, sauvegarde confirmée, valeur exacte relue par nouvelle navigation vers l’éditeur. |
| Fermeture des sessions QA | Navigateur marchand déconnecté; formulaire de connexion affiché et route protégée restant à la connexion. Deux logouts locaux Classic `204` à 23:09:34.743 UTC et déconnexion du navigateur client indépendant déjà vérifiés. Toutes nos sessions QA sont fermées. Au moment du reçu, deux comptes Classic, une fiche privée et les deux comptes indépendants étaient encore présents en production, sans constituer des données de préproduction. |
| Stripe fonctionnel | Dernier contrôle après redémarrage à 22:32 UTC : trois endpoints canoniques `503 provider_not_configured`. Accès/configuration Sandbox et recette Checkout/webhook authentique encore nécessaires. |

Le passage de 3deb à `90e04de5c65450e5f9e55c6f43a79d50001c76dc` n’ajoute aucune migration ni configuration. Sa différence API extrait la même table d’alias dans `server/directory-trades.mjs`, déjà incluse par le glob du Dockerfile. La CI, le contrôle PostgreSQL/API et les parcours de base marchand/guest ont réussi sur ce SHA. Le manifeste web canonique le servait à 22:37 UTC; le web est depuis passé à 1758, tandis que l’API conserve son propre reçu de 44 assertions à 22:40 UTC et sa lecture directe à 23:22 UTC. Les PR #273, #274, #275 et #276 n’ajoutent pas de différence API nécessitant un nouveau déploiement. Le reçu précédent de 44 contrôles sur 3deb reste distinct.

La livraison Classic reste limitée aux migrations `20261126080026`, `20261127040944`, `20261201023523`, `20261202033623`, `20261202043615` et `20261205070000`. Les deux nouvelles migrations d’administration Classic sont hors de ce lot. Les fonctions/migrations Stripe n’ont pas changé entre 3deb et 90e04. La création, la connexion publique, l’isolation, le rôle merchant, l’édition persistante et sa restauration sont vérifiés pour les comptes QA ordinaires. Le clic Menu est maintenant vérifié sur 1758. Aucun test courriel n’a été effectué. L’approbation admin du parcours indépendant et la recette fournisseur Stripe restent ouvertes : les objectifs de parcours connectés complets et de Sandbox ne sont pas acceptés. Identités, contenu de fixture, archives et chemins de sauvegarde restent privés. Reçus et liens CI : [production du 5 décembre](qmaps-production-verification-2026-12-05.md).

## Evidence externe via GitHub Actions — 5 décembre 2026
- Workflow manuel **`QMAPS production read-only verification`** : prend le SHA **réellement déployé** de l'API et l'UUID d'une fiche publique connue. GitHub exécute les contrôles depuis son propre runner, pour différencier une erreur DNS du runtime de chat de la disponibilité réelle QMAPS. Aucun accès serveur n'est accordé.
- Le contrôle exige état PostgreSQL JSON, 16 refus `401` sur les routes de revendication, deux pages d'annuaire et SHA API stable sur les quatre origines.
- Option `client`, `merchant`, `admin` : recette authentifiée **en lecture métier uniquement** avec comptes `qa-` fournis via GitHub Secrets, sans afficher leurs identifiants. Le script ouvre/ferme les sessions, mais ne déclenche ni réclamation, ni décision, ni Stripe.
- **Ne pas traiter cette vérification comme un déploiement**. Après exécution, consigner le run, le SHA servi et les résultats dans le [suivi canonique #17](https://github.com/takatakca/qmaps/issues/17). Le #266 est fermé comme doublon. Séparer les refus anonymes vérifiés, les parcours connectés et la recette Stripe Sandbox isolée.



## Procédure actuelle — Coolify

Le site web et l’API PostgreSQL sont deux ressources distinctes. Utiliser l’hébergement QMAPS existant et le [suivi de lancement #17](https://github.com/takatakca/qmaps/issues/17) pour la dernière preuve de production. Une CI réussie, le manifeste du site et une réponse de santé API ne prouvent pas la même chose.

1. **Avant de déployer l’API.** Confirmer le SHA exact de `main` et ses workflows réussis, ainsi que la ressource `qmaps-api-postgresql` et sa cible PostgreSQL. Relever le déploiement API et la version web actuellement en service. Avant d’appliquer une migration ou un import, vérifier la sauvegarde et les changements à appliquer. Pour auditer la cible active avec la révision candidate et vérifier la restauration, suivre la [procédure du registre et des sauvegardes](registre-migrations-et-sauvegarde.md). Le [guide serveur](../server/README.md) décrit aussi la construction de l’image.
2. **Déployer et contrôler l’API.** Sur la ressource Compose déjà en place, faire fournir le commit source par Coolify au build. Contrôler le résultat de `qmaps-migrate`, puis la santé et le SHA de l’image sur l’API directe et les domaines web. Le contrôle ci-dessous exige aussi deux pages distinctes et le `401` JSON des préférences sans session.

   ```sh
   node scripts/verify-live-routing.mjs --api-sha "$QMAPS_APPROVED_API_SHA" --directory-pages --claim-routes "$QMAPS_PUBLIC_LISTING_ID" --claim-receipt-route "$QMAPS_PUBLIC_LISTING_ID"
   ```

   Remplacer la variable par le SHA complet approuvé pour l’API ou la renseigner dans le shell. Ce n’est pas un secret. Le contrôle relit le SHA API des quatre points d’accès avant et après ses requêtes GET. Entre les deux, il exige aussi la santé PostgreSQL JSON de l’API directe et le refus `401` JSON privé sans cache sur la route de reçu de revendication. Un `503` de `api.qmaps.ca/v1/health` ou un `404` sur le reçu bloque la preuve. L’API de revendication considère aussi le schéma indisponible si ses fonctions de gestion ou de reçu ne sont pas prêtes. Si une lecture manque ou change, la preuve échoue même si les routes ont répondu comme prévu. Un `404` sur la pagination ne confirme pas un annuaire vide et bloque sa bascule.
3. **Vérifier le web séparément.** Le contrôle public sur `qmaps.ca` et `www.qmaps.ca` relit le manifeste avant et après l’accueil, `/compte`, `/historique`, `/merchant`, `/merchant/guest-manager` et `/admin/businesses`. Chaque page doit charger la même entrée JavaScript. Le contrôle compare les chemins et les octets de l’entrée et des modules de ces routes sur les deux domaines. Une réponse `404`, un fichier JavaScript servi en HTML, un écart entre les domaines ou un changement de SHA pendant la lecture fait échouer la preuve.

   ```sh
   node scripts/verify-live-routing.mjs --web-sha "$QMAPS_APPROVED_WEB_SHA"
   ```

   Utiliser le SHA Web complet, qui peut différer du SHA API. Ce contrôle ne lance pas le JavaScript, ne prend pas de session et ne valide pas un parcours connecté. Lire séparément le manifeste de [qmaps.takatak.ca](https://qmaps.takatak.ca/qmaps-release.json) si cette destination est concernée. Vérifier aussi la recherche dans le site, y compris « Voir plus de résultats ». La pagination est en production depuis la [PR #81](https://github.com/takatakca/qmaps/pull/81). Sa preuve du 29 novembre associe le SHA web `93d3874d529e80204731ffa293df084ac2a6ca27` au SHA API distinct `ada817d19c79377dfcd78bd2f67e244208fe6815`. Cette preuve ne valide pas la publication des fiches.
4. **Séparer publication et vérification.** Pour la recette sur la production, rester en lecture seule sur les données métier. Suivre la [recette par rôle](verification-authentifiee-qmaps.md) avec les comptes QA existants et autorisés. Exercer les écritures métier et le nettoyage de ces essais sur la pile jetable. Réserver Checkout, le webhook, sa rediffusion et le portail à la [recette Stripe Sandbox](preproduction-verification-stripe-sandbox.md) en préproduction isolée. Ne pas utiliser le runtime Classic de production et ne déclencher aucun paiement réel. Pour une publication de fiches autorisée, utiliser séparément la [procédure du lot pilote](quebec-directory-expansion.md#activer-ou-retirer-le-lot-après-la-recette). Consigner les résultats par environnement et les deux SHA dans le ticket #17.

### Retour arrière

- Stopper la bascule ou la publication concernée. Identifier si la régression vient du web, de l’API ou des fiches. Utiliser le dernier déploiement vérifié de la ressource **concernée** dans Coolify. Avant de restaurer une ancienne image API, vérifier qu’elle accepte le schéma effectivement en place et que le redéploiement ne lance pas de migration incompatible. Ne pas recréer les volumes ni restaurer la base de production pour revenir à un build précédent. Si le schéma est incompatible, le responsable de la base choisit un correctif ou une restauration testée séparément.
- Consulter aussi le contrôle CI `upgrade-rollback`. Deux recettes isolées reconstruisent les révisions `6d828b39d57c808a667efefcf80ab8945956c888` et `8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396`. La seconde est la révision API observée publiquement le 15 décembre 2026. Chaque recette migre un volume PostgreSQL jetable, revient à l’image de départ avec le schéma migré puis redémarre l’image candidate sans nouvelle migration. Vérifier les révisions servies, le reçu exact de la demande approuvée, le profil attribué et les préférences des deux comptes après la reprise.
- Sur la référence `8e6ffa90`, une seconde fiche sert à déposer une demande avant migration et à la retirer sur le candidat. Après le retour à l’ancienne API, les décisions tardives doivent échouer en 409 et une nouvelle demande doit rester possible. Au redémarrage du candidat, relire les deux reçus distincts sans renvoyer les demandes. Un ancien retrait rejoué doit échouer en 409 et laisser la nouvelle demande seule en attente.
- Sur la base jetable, le contrôle retire puis rétablit chaque droit nécessaire à la connexion, à la lecture des sessions et des rôles et aux compteurs de la console. Il vérifie aussi les droits de lecture de la fiche publique, de décision administrative et de gestion de la file après attribution. Le test distingue les droits du visiteur, du compte connecté et de la passerelle. Les deux routes de santé doivent renvoyer un 503 JSON générique pendant chaque interruption, puis 200 après rétablissement. Ce signal complète la vérification des parcours connectés.
- Le registre physique, la sauvegarde et l’image de retour de production restent à vérifier sur la cible autorisée. Si la révision de retour change, mettre à jour le [workflow](../.github/workflows/qmaps-standalone.yml) et les attentes de la recette.
- Vérifier le SHA du composant rétabli, la santé, le catalogue et le refus des routes privées sans session. Pour une image qui précède le manifeste API, utiliser le SHA du déploiement enregistré dans Coolify et vérifier ses parcours publics attendus. Ne pas prendre un `404` sur le manifeste ou sur la pagination pour une preuve de succès de ces fonctions.
- Le déploiement d’une image n’enlève pas les fiches déjà chargées. Pour retirer le lot, appliquer uniquement son [retrait ciblé](quebec-directory-expansion.md#activer-ou-retirer-le-lot-après-la-recette) avec le même manifeste privé et relire le reçu. Documenter séparément les fiches préservées et confirmer l’état public sur les deux domaines.

## Archives — procédures antérieures au déploiement API PostgreSQL

Les sections suivantes conservent les décisions historiques. Elles ne sont pas des instructions de publication pour la pile actuelle.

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

## Contrôle de publication — 16 octobre 2026
- Dernier SHA applicatif validé `731ba7a9e7f6b0288f8699bb8b1089259343778c`, CI [38943539936](https://github.com/takatakca/qmaps/actions/runs/38943539936) réussie. La publication SSH liée a conclu `skipped` (run 38943737812).
- Les requêtes directes vers `https://qmaps.ca` échouent à la résolution DNS depuis l'environnement de vérification : aucune affirmation de disponibilité en ligne n'est possible.
- Le projet Supabase QMAPS `ldvkebjfuldnemfdoted` n'est pas listé et refuse `get_project`. Aucune des migrations/fonctions nouvelles n'a été installée par cette session.

## Migration additionnelle — 16 octobre 2026
- Ajouter **après les migrations existantes** `supabase/migrations/20261016180000_private_business_category_visibility.sql`, uniquement après confirmation du projet QMAPS. Elle modifie la politique SELECT de `public.business_categories`, sans changer de données.
- Recette RLS indispensable : un visiteur voit les catégories des commerces actifs ; un propriétaire voit aussi ses brouillons ; un autre propriétaire ne voit pas les brouillons ; un administrateur voit les associations modérées.
- **Aucune application réelle** : le projet Supabase QMAPS demeure refusé à cette connexion. Ne pas déclarer la migration active sans preuve SQL.



## Point de contrôle — 15 octobre 2026
- Dernier `main` avant cette documentation : `2af6db645918c457b3972c6bed50b5c641d81290` ; vérifier la CI correspondante et celle de la relève.
- Workflow SSH protégé contre `workflow_dispatch` sans CI réussie sur le SHA exact. Validation du chemin avant rsync, contrôle post-déploiement `/qmaps-release.json`.
- Suite à une erreur de génération, le YAML de publication a été rétabli, les blocs dupliqués supprimés et l'analyse syntaxique de tous les workflows a été ajoutée à la CI GitHub. CI avec étape Ruby validée : [38804537975](https://github.com/takatakca/qmaps/actions/runs/38804537975).
- **Aucune publication sur qmaps.ca n'a été déclenchée.** Exécutions SSH `skipped`. Cible réelle encore inconnue et projet Supabase QMAPS non accessible.
- Ne pas activer `QMAPS_DEPLOY_ENABLED` sans vérifier host, propriété du domaine, SSL, répertoire et secrets ; ne jamais exécuter les migrations sur une autre base.



## Durcissement du pipeline — 15 octobre 2026
- L'exécution manuelle `workflow_dispatch` exige désormais une CI `push` **réussie sur le SHA exact de main**. Un succès ancien sur une autre révision ne suffit pas.
- Contrôle supplémentaire des chemins distants SSH pour empêcher copie accidentelle à `/`, `/home` ou autre racine non dédiée. Le répertoire réel reste à confirmer par le propriétaire d'hébergement.
- Dernière CI de code validée avant ce changement : `f61a32f57a277c812403ca35d4fc1b6ebde907d3`, run [38803826151](https://github.com/takatakca/qmaps/actions/runs/38803826151) (success). Déploiement réel **toujours non effectué**.

## Dernière preuve connue (2026-10-14)
- Code déposé sur `main` au SHA `328d8918a8cf6dccb249425628d5411d128b3f6e`; GitHub CI [38624571461](https://github.com/takatakca/qmaps/actions/runs/38624571461) à confirmer. Dernière CI verte vérifiée : `f774e0af`, [38624432519](https://github.com/takatakca/qmaps/actions/runs/38624432519).
- **Déploiement sur `qmaps.ca` : aucune preuve de succès.** Le workflow SSH a été `skipped` à chaque exécution ; site et certificat non accessibles depuis les outils de vérification, adresse DNS non résolue.
- **Migrations et fonctions Supabase QMAPS : non appliquées par cet agent, non vérifiées en production.** L'accès au vrai projet `ldvkebjfuldnemfdoted` est refusé. Seules les modifications GitHub peuvent être considérées comme réalisées.
- Lancer le vrai déploiement seulement après validation de la cible ; enregistrer SHA et horodatage du manifeste accessible par HTTPS, puis le résultat des tests sur base réelle dans ce document.


## Cible
- Branche : `main`, build statique Vite, artefact `dist/`.
- Domaine cible déclaré : `https://qmaps.ca`.
- Hébergement **non identifié de manière vérifiée**. MochaHost/cPanel a été évoqué dans l'écosystème TAKATAK, mais **ne doit pas être présumé pour QMAPS**.
- Vérification du 2026-10-14 : `getent ahostsv4 qmaps.ca` n'a retourné aucune adresse dans l'environnement disponible ; `curl -I https://qmaps.ca` et `www` ont échoué sur la résolution de nom. Aucun statut SSL, répertoire ou contenu déployé n'a pu être confirmé.

## GitHub Actions
1. `.github/workflows/ci.yml` exécute lint, vérification TypeScript explicite, tests, contrôles de lancement, build et GO/NO-GO.
2. `.github/workflows/takatak-integration-checks.yml` vérifie la fonction HMAC et la fonction de réponse commerçant avec Deno.
3. `.github/workflows/qmaps-ssh-deploy.yml` compile sur GitHub, transfère `dist/` via rsync/SSH, vérifie HTTPS. Les événements provenant d'un autre dépôt, une branche hors `main`, une CI échouée et les exécutions non activées ne doivent pas déclencher de publication.
4. L'activation requiert `QMAPS_DEPLOY_ENABLED=true` plus `QMAPS_DEPLOY_HOST`, `QMAPS_DEPLOY_USER`, `QMAPS_DEPLOY_WEB_ROOT`, `QMAPS_DEPLOY_SSH_PRIVATE_KEY`, `QMAPS_DEPLOY_KNOWN_HOSTS`, `QMAPS_PRODUCTION_URL` et les secrets de build documentés dans [github-ssh-deployment.md](github-ssh-deployment.md).
5. Aucun secret de serveur ne doit être versionné, y compris dans la relève.

## Suivi de publication
- Issue P0 : https://github.com/takatakca/qmaps/issues/6.
- GitHub CI + TypeScript typecheck : réussite au SHA `23aa06e4e38dafc8be6cf30e59eddf426cf533ac` (https://github.com/takatakca/qmaps/actions/runs/38615907405). Ce résultat n'est pas une vérification en ligne.
- Publication SSH sur qmaps.ca : **non effectuée** via le workflow (tâches `skipped`, activation non configurée).

## Base et APIs — étapes séparées
Le projet Supabase du dépôt est `ldvkebjfuldnemfdoted`. La connexion actuellement accessible ne le liste pas ; **ne pas exécuter de migration sur un autre projet**. Une fois l'accès correct établi :
- Sauvegarder et comparer, dans l'ordre : `20261011120000_takatak_workspace_and_review_reply.sql`, `20261014190000_guard_takatak_columns_and_review_replies.sql`, `20261014210000_guard_inserts_and_business_owner_assignment.sql`, puis `20261014220000_nullable_business_coordinates_no_fallback.sql`, puis `20261014230000_protect_business_verification_and_rating_integrity.sql`, puis `20261014231000_guard_review_moderation_integrity.sql` (tous sous `supabase/migrations/`).
- Appliquer seulement les migrations manquantes après vérification de l'ordre, dont `supabase/migrations/20261014220000_nullable_business_coordinates_no_fallback.sql` après les migrations de protection ; elle supprime les défauts de coordonnées montréalaises sans changer les anciennes fiches.
- Configurer les secrets fonctionnels et vérifier `takatak-match-businesses` (HMAC), `takatak-link-business`, `takatak-reply-review` et `merchant-reply-review` (JWT).
- Tester l'interdiction aux auteurs d'avis de modifier les champs de modération, les compteurs de réactions et leur identité/entreprise, tout en permettant la mise à jour normale de leur propre avis. Les accès admin et fonctions serveur doivent rester opérationnels.
- Tester en conditions autorisées le refus marchand sur `businesses.is_claimed`, `avg_rating` et `reviews_count`, l'autorisation admin, et la recomputation des notes lors d'un avis. Aucune de ces vérifications SQL n'est encore exécutée sur la production.
- Vérifier les fonctions Stripe, leur liste blanche d'origines et le traitement des webhooks avec des tests autorisés.

## Contrôle anti-version périmée et empreinte de production
- Le workflow compare le commit à publier avec `refs/heads/main` juste avant la construction ; il refuse les exécutions CI anciennes.
- Le build publie `/qmaps-release.json` avec le SHA exact du commit source. Après rsync, le workflow exige que le contenu HTTPS public corresponde **octet pour octet** à `{"sha":"<SHA>"}`.
- L'artefact de version n'inclut aucune clé ; il n'est pas une preuve des migrations ou de la santé métier.
- Si le contrôle échoue, le déploiement doit être considéré en échec et le site restauré ou corrigé avant activation du trafic.

## Conditions d'un GO réel
CI verte sur SHA exact, accès HTTPS valide, routes SPA, `robots.txt` et sitemap, version déployée traçable, vérifications de login, RLS cross-merchant, cartes, avis, abonnements et retour arrière connu. Les seules CI vertes ne prouvent pas une production fonctionnelle.

## Récupération
En cas de panne, désactiver `QMAPS_DEPLOY_ENABLED`, remettre les fichiers du précédent artefact/backup, vérifier HTTPS, inspecter journaux. Toute migration DB nécessite une procédure de correction dédiée, jamais une suppression automatique.
