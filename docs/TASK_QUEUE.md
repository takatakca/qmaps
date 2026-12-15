## Addendum — résultat du CI post-fusion #369 — 10 décembre 2026 — 17:18 EST (22:18 UTC)

- Le SHA de code fusionné #369 reste `1120eaaaaa0d18a0709f109bcfb47b9117101387`. Les commits de continuité ont ensuite avancé `main` jusqu'à `5bf12e72e8bd390b7c06bbf41df5d7af9facad63` (puis le présent addendum).
- **CI #48660057631 : échec confirmé** au premier essai. `bun run go:no-go:json` a renvoyé `NO-GO`, 3/4 étapes réussies. Launch checks, build et snapshot de release sont passés; l'étape `Tests` interne a résumé l'échec comme `Vitest failed suites: src/test/ownedWaitlistForm.test.tsx`. Dans ce job, lint, TypeScript, le premier step Test, Chromium loopback et Chromium launch avaient tous réussi. Le test Go/No-Go relance une seconde fois `bun run test`; aucune assertion détaillée n'a été exposée par le résumé du script. Ce seul constat ne démontre pas un défaut causé par #369.
- **Relance ciblée demandée :** `rerun_failed_workflow_run_jobs` a été acceptée. Au contrôle suivant, l'exécution #48660057631 était `queued`, sans résultat du nouvel essai. Ne pas marquer le CI comme vert avant son achèvement.
- **Autres workflows post-fusion :** [API/PostgreSQL #48660057643](https://github.com/takatakca/qmaps/actions/runs/48660057643) `success` (jobs standalone et upgrade/rollback); [marchand/invité #48660057753](https://github.com/takatakca/qmaps/actions/runs/48660057753) `success`.
- Les commits de notes sur `5bf12e7` ont eux-mêmes déclenché les runs push #48660790429 (CI), #48660790870 (API/PostgreSQL), #48660790358 (marchand/invité); tous étaient `queued` au dernier contrôle. Ils devront être relus sur leur SHA exact.
- **Décision actuelle : NO-GO automatisé en attente de rejeu.** Aucun correctif de test n'a été apporté sans reproduction ni environnement de checkout local; l'accès réseau de l'environnement ne résout pas `github.com`. Priorité : inspecter le résultat du rejeu et les runs des notes; si la même suite échoue de nouveau, reproduire sur un environnement disponible avant de corriger. Aucun déploiement LIVE ni courriel de fin.

---

## File active réconciliée — 10 décembre 2026 — 17:13 EST (22:13 UTC)

Les priorités ci-dessous remplacent le statut actif du 6 décembre pour le suivi courant; les reçus historiques restent inchangés plus bas. La fusion d'une PR ou un test jetable ne ferme jamais un contrôle LIVE.

| Priorité | État observé | Étape exacte de clôture |
| --- | --- | --- |
| P0 | **CI post-fusion #369 en cours** au relevé : CI #48660057631 et API/PostgreSQL #48660057643 `in_progress`; parcours #48660057753 `success`. | Relire les trois runs et confirmer succès pour le SHA `1120eaaaaa0d18a0709f109bcfb47b9117101387`; traiter tout échec sur cette branche avant d'appeler la tranche livrée. |
| P0 | **API LIVE non rattachée au HEAD actuel.** Dernier reçu #17 comment #7600900846 (21:31:39 UTC) : API `8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396`, antérieure à la fusion #369; un GET anonyme du nouveau reçu de modération est signalé `404`. | L'opérateur doit ouvrir l'accès à la ressource Coolify `qmaps-api-postgresql`; relever le SHA réellement servi, l'état PostgreSQL et le registre; produire une sauvegarde restaurée sur une base distincte; comparer les migrations présentes/manquantes; garder la révision précédente; déployer seulement le SHA autorisé; rejouer le workflow public avec le vrai SHA et une fiche publique existante. Pas de migration ni déploiement sans cette séquence. |
| P0 | **Recette par rôle non complète.** Les reçus publics récents sont anonymes; QA client, marchand, revendication approuvée, administrateur et reçu administrateur distincts. | Suivre la [recette authentifiée](verification-authentifiee-qmaps.md#vérifier-un-rôle-en-production-en-lecture-seule) avec les sessions QA déjà autorisées. Vérifier les lectures positives, l’isolation des comptes, les rôles et les reçus. Si les sessions ou le couple compte-fiche autorisé manquent, consigner le blocage. |
| P0 | **Zéro Supabase non atteint.** Les consommateurs Classic incluent encore Auth/PostgREST/Storage/Functions; les migrations de consumers continuent. | Finir les consumers restant après parité d'identité, droits, fichiers/médias, conversations, notifications, projets et facturation; tester les contrats et migration/restauration; ne pas arrêter/annuler Supabase avant preuve de bascule complète. Les PR #349 (collections) et #347 (avis marchands) restent ouvertes et hors de cette reprise. |
| P0 | **Stripe Sandbox non prouvé.** Le code CI utilise un fournisseur simulé; les endpoints publics historiques ont signalé `503 provider_not_configured`. | Obtenir accès à un Sandbox dédié QMAPS et un environnement préproduction isolé; configurer uniquement les secrets autorisés après vérification du compte; exécuter Checkout, webhook signé, reçu idempotent, rejeu, statut, portail et résiliation dans le Sandbox isolé. Aucun paiement réel. |
| P1 | **Android/iOS et boutiques incomplets.** Run natif documenté #62 a produit APK test et AAB non signé; la signature nécessite la clé de téléversement existante du titulaire. iOS signé/IPA, QA physique et soumissions actuelles non prouvées. | Récupérer uniquement la clé Android originale autorisée; générer et vérifier les paquets signés; utiliser l'équipe Apple et le profil existants; tester sur appareils réels; vérifier dépôts et états Play/Amazon/TestFlight/App Store. Ne pas créer de nouvelle identité de signature. |
| P1 | **Support et feu vert propriétaire partiels.** Réception des quatre boîtes confirmée le 28 novembre, mais surveillance et SLA humain non attestés; signature de lancement absente. | Faire confirmer la surveillance/astreinte, les délais de réponse et le responsable 72 h; obtenir la signature de Matt sur le candidat et les preuves exactes. |
| Info | **Autres scopes ouverts** | #349 (collections, brouillon; accord Matt requis avant fusion) et #347 (avis marchand, brouillon) restent assignés aux flux existants; ne pas modifier les mêmes surfaces. |

**Dernière preuve LIVE connue (historique, pas une vérification fraîche ici) :** issue #17 commentaire [#7600900846](https://github.com/takatakca/qmaps/issues/17#issuecomment-7600900846), daté 2026-12-10 21:31:39 UTC : Web `f1ccf9d601c53299532e1fd45181831d12a77f2e` sur qmaps.ca/www; API `8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396`. Les URLs directes de manifeste/santé n'ont pas pu être lues depuis cette session et le workflow manuel n'est pas dispatchable via les outils disponibles.

---

## File active — 6 décembre 2026 (résultats LIVE et étapes restantes)

**Dernier contrôle de publication, 19:29 UTC :** web `107485a1c57d08526eb2fdeda6958a30d523e11d` servi en `200` sur les trois domaines; API toujours `90e04de5c65450e5f9e55c6f43a79d50001c76dc`. Les migrations 021/022 et les routes Stripe Node restent à livrer sur cette ressource API distincte.

**Tranche de code finalisée :** [PR #297](https://github.com/takatakca/qmaps/pull/297) fusionnée en `107485a1c57d08526eb2fdeda6958a30d523e11d`, après quatre CI vertes sur `d4c582c5`. Le backend Stripe, sa migration 022 et sa recette HTTP/SQL sont intégrés. Livrer séparément l’API après sauvegarde et registre vérifiés, puis migrer les consommateurs et retours Classic avant d’accepter un parcours indépendant. Le fournisseur simulé en CI ne ferme aucune étape Stripe Sandbox. Les lectures et interactions de production ci-dessous conservent leurs dates et leur portée.

Signé **ChatGPT — coordination Taktak**. L’[issue #17](https://github.com/takatakca/qmaps/issues/17) reste le suivi canonique; le #266 est fermé comme doublon. Cette file remplace les priorités et états courants plus anciens conservés sous les titres historiques ci-dessous. Les dépendances de connexion, code, signature ou paiement du propriétaire restent en attente; elles ne valent pas acceptation du projet à 100 %.

**Complément de 19:02–19:04 UTC :** PR #295/#296 fusionnées, web `d94b357da028c876725425004eafaa0005781d34` servi sur les trois domaines, API toujours `90e04de`. La présence de claim/profile est reconfirmée par huit `401` anonymes à 18:52 UTC. Le correctif de liste des conversations est publié; seules ses entrées anonymes ont été vérifiées dans le navigateur, sa course entre comptes est couverte en tests isolés. La tranche [Stripe Node/PostgreSQL](stripe-independent-api.md), avec migration 022, est une préparation backend séparée : livraison API, migration des écrans Classic et recette fournisseur restent ouvertes.

| Priorité | État au 6 décembre | Étape et critère de clôture |
| --- | --- | --- |
| P0 | Web et santé vérifiés; API partiellement en retard | Trois manifestes web `200` sur `f0ccc86698b19fd2c3ff80b899ca141cb05ce2e3`; API directe `90e04de5c65450e5f9e55c6f43a79d50001c76dc` et quatre santés `200`. La nouvelle lecture `/places/{id}/billing/subscription` reste en `404` sur les quatre origines à 18:27 UTC. Livraison API `021` en attente; application de la migration `021` non vérifiée aujourd’hui. Contrôler le registre SQL, achever la livraison, puis constater la bonne route et la lecture autorisée. |
| P0 | Livraison API en attente d’accès | Le navigateur cloud arrive au formulaire Coolify; le navigateur local connecté n’est pas accessible. Aucun déploiement ni migration effectué par cette reprise; le registre physique PostgreSQL n’a pas été relu aujourd’hui. Reprendre sur la ressource API existante avec sauvegarde/restauration et reçus; un déploiement web ne livre pas ce backend. |
| P0 | Lectures client HTTP réussies | Deux comptes existants sur trois origines : six connexions, identité et lectures favoris/préférences, refus console `403`; six logouts `204`, six cookies ensuite refusés `401`. Aucun changement métier. Conserver ce reçu distinct des parcours administrateur/propriétaire encore non acceptés. |
| P0 | Lectures des revendications vérifiées; gestion propriétaire non acceptée | Second passage canonique entre 18:39:44 et 18:39:52 UTC : les mêmes deux comptes obtiennent chacun `/me/claims` et `/me/places` en `200` avec listes vides; le mauvais contexte de compte est refusé en `409`. Deux logouts `204`, puis deux cookies refusés `401`; API `90e04` stable avant/après. Aucun couple propriétaire/fiche indépendant existant dans ces comptes, donc aucune lecture propriétaire positive démontrée. |
| P0 | Isolation Classic vérifiée par HTTP | À 18:42:35–18:43:30 UTC (13:42–13:43 Toronto), deux comptes QA existants non administrateurs, dont seul le propriétaire est marchand : fiche privée conforme à sa référence, propriétaire `1` ligne, tiers `0`, anonyme `0`; abonnements et événements `0` pour les deux comptes. Dix-sept requêtes (13 GET, 4 POST login/logout), quinze `200`, deux `204`. Cette lecture n’accepte ni interface connectée, ni Stripe, ni cycle de revendication. |
| P0 | Navigation publique vérifiée dans sa portée | Suggestion de métier, filtre de catégorie, retrait de ville, fiche publique et entrée de revendication avec référence conservée. La carte montre explicitement son état vide; pas de preuve de marqueurs géocodés, de revendication envoyée ni de parcours connecté dans ce navigateur. |
| P0 | Stripe non configuré | À 18:36 UTC, Checkout, portail et webhook répondent chacun `503 provider_not_configured`. Accès/configuration et cycle fournisseur authentique restent ouverts : événement signé, reçu durable, état d’abonnement, rejeu, portail et annulation. Aucun paiement ni événement simulé ne ferme cette étape. |
| P0 | Zéro Supabase non atteint | Achever la migration des parcours encore dépendants de Classic Auth/PostgREST/Storage/Functions vers l’API autonome, puis prouver leur parité avant retrait de l’ancienne pile. Les lectures client et la CI ne remplacent pas cette migration. |
| P1 | Android construit et exécuté; signature bloquée | Le run natif [47655387613](https://github.com/takatakca/qmaps/actions/runs/47655387613) réussit build, vérificateur et émulateur; l’étape de signature échoue faute de clé du titulaire. Conserver ce garde-fou, obtenir ensuite les paquets signés et les reçus de boutique. Aucun nouveau paquet prêt pour production n’est déclaré. |
| P1 | iOS CI réussie; distribution non prouvée | Le job iOS du même run réussit. Signature IPA, appareil physique, TestFlight/App Store et autres boutiques restent distincts et non acceptés. |

Les deux passages de l’API indépendante totalisent huit sessions ouvertes et révoquées, sans mutation métier. Les deux sessions Classic ont reçu un logout local `204`, puis leurs jetons ont été supprimés; aucune invalidation instantanée des JWT d’accès n’est affirmée. Aucun nouveau compte, changement de rôle, mutation métier, appel fournisseur ni changement de configuration par ces lectures.

Les PR [#292](https://github.com/takatakca/qmaps/pull/292), [#293](https://github.com/takatakca/qmaps/pull/293) et [#294](https://github.com/takatakca/qmaps/pull/294) sont fusionnées; zéro PR ouverte au début de cette reprise. Les suites CI, API/PostgreSQL et parcours marchand/visiteur sont vertes sur `f0ccc866`, indépendamment du blocage de signature native. Aucun changement de rôle, résiliation ou action réservée au propriétaire n’est effectué.

Reçus : `dec06/auth-client/client-readonly-receipts.json`, `dec06/auth-client/claim-history-readonly-receipts.json`, `dec06/classic-readonly/classic-readonly-receipts.json`, `dec06/public-browser-receipts.json` et fichiers `dec06/public-audit/`. Le module navigateur `/assets/index-CMUFgQq2.js` correspond à l’index canonique; son association au SHA web repose sur les manifestes HTTP séparés avant/après, pas sur un SHA supposé lu au moment de chaque clic. Les quatre `404` actuels concernent l’abonnement : l’ancien constat claim/manage est historique et remplacé par le [reçu du 5 décembre](qmaps-production-verification-2026-12-05.md).

---

## Historique — point de relève du 5 décembre 2026 (heure de Montréal)

> Ce point de relève remplace l'en-tête « État courant … après PR #281 » conservé plus bas comme historique. Le code fusionné n'est pas automatiquement une preuve de version servie.

- **Source GitHub :** `main` = `38873742df88a331a960649c96f9742ef307f516` ([PR #289](https://github.com/takatakca/qmaps/pull/289)), avec CI, PostgreSQL/API et parcours client/marchand **réussis sur ce SHA** : [CI](https://github.com/takatakca/qmaps/actions/runs/47593935683), [API](https://github.com/takatakca/qmaps/actions/runs/47593935708), [parcours](https://github.com/takatakca/qmaps/actions/runs/47593935701).
- **API propriétaire :** la PR #289 ajoute la lecture du plan, du statut et de la période d'abonnement par le propriétaire dans PostgreSQL indépendant, sans identifiants Stripe. Cette fonctionnalité est **vérifiée en recette isolée uniquement**; aucune bascule de la facturation Classic ni de Stripe Sandbox n'est démontrée par cette CI.
- **Production :** dernier reçu identifié dans [issue #17](https://github.com/takatakca/qmaps/issues/17) : web livré après #285, API indépendante `90e04de5c65450e5f9e55c6f43a79d50001c76dc`. Ne pas attribuer le SHA `38873742` à l'API ou au Web sans nouveau manifeste live vérifié. [Déploiement SSH](https://github.com/takatakca/qmaps/actions/runs/47594219101) **skipped**.
- **Android :** [PR #285](https://github.com/takatakca/qmaps/pull/285) signée/fusionnée au dépôt; [PR #286](https://github.com/takatakca/qmaps/pull/286) corrigée/fusionnée. [Run natif #56](https://github.com/takatakca/qmaps/actions/runs/47592208170) vert sur la branche de correction. [Run natif main #57](https://github.com/takatakca/qmaps/actions/runs/47592818262) : vérificateur et parcours émulateur réussis, mais échec attendu de la signature propriétaire par absence de clé GitHub. Aucun nouveau paquet signé validé. [Checklist](app-store-readiness.md).
- **PR restantes :** la #287 a été fermée comme doublon documentaire de #285/#286. La [#288](https://github.com/takatakca/qmaps/pull/288) contient la matrice Yelp/QMAPS de 15 écrans, mais avait des conflits avec `main`; la reprise porte cette matrice sur une branche fraîche pour validation avant fusion.
- **P0, zéro Supabase réel :** les écrans Classic conservent des appels Supabase Auth, PostgREST, Storage et Functions. Le backend Node/PostgreSQL indépendant ne les remplace pas tous. Priorité : migrer un parcours marchand complet avec vérifications de session, propriété et isolation, puis le suivant; garder la pile Classic et les sauvegardes jusqu'à preuve de parité.
- **P0, paiements :** aucune recette QMAPS Stripe Sandbox Checkout / webhook signé / portail / annulation acceptée; les dernières observations de facturation indiquaient `503 provider_not_configured`. Aucun paiement live ni résiliation effectué.
- **Contrôles avant publication :** comptes QA autorisés pour la lecture seule en production; écritures et rejouages sur une pile isolée; confirmation des clés via coffre; signature et appareil réel pour les boutiques; responsable de garde et approbation finale du titulaire.

Signé ChatGPT — reprise du dossier QMAPS; aucun secret ni mutation métier inclus.

---

## Historique — état du 5 décembre 2026 après PR #281

Source de vérité : [issue #17](https://github.com/takatakca/qmaps/issues/17), [reçu de production #280](https://github.com/takatakca/qmaps/issues/17#issuecomment-7448559236), [PR #281](https://github.com/takatakca/qmaps/pull/281) et [run natif post-fusion #49](https://github.com/takatakca/qmaps/actions/runs/47589806698). Les anciens points #266 sont historiques et remplacés par le suivi #17.

### Versions et contrôles
- **GitHub main :** `5072b88a9025ad088ca257f31d1422bd273b8613`, commit de fusion #281 signé et vérifié. PR #281 ajoute le vérificateur du certificat AAB.
- **Web en production :** les manifestes de `qmaps.ca`, `www.qmaps.ca` et `qmaps.takatak.ca` ont servi `a94bff8c2fba2b3408797a52de0c80f91b1e0a36` à 19 h 34 (Montréal). C'est le SHA Web; il diffère de main parce que #281 ne change que le pipeline natif et la documentation.
- **API Node/PostgreSQL indépendante :** `90e04de5c65450e5f9e55c6f43a79d50001c76dc`; le contrôle en lecture seule #280 a réussi 44/44 sur les origines directes et proxifiées.
- **Coolify :** déploiement API `qin1uk8bknpz3pqyeu0slwdw` documenté Finished en 64 s. Le reçu #280 confirme la révision Web servie, mais ne donne pas un nouvel identifiant Coolify Web distinct.
- **CI après fusion #281 :** run natif #49 déclenché. Le run #49 est terminé avec succès, mais le step de signature a été ignoré parce que la clé de téléversement du propriétaire n'est pas configurée dans GitHub Actions. Les artefacts sont uniquement APK debug, AAB non signé et builds iOS simulateur/iPhone non signé. Aucun paquet signé n'existe.
- **PR et reçus :** [#283](https://github.com/takatakca/qmaps/pull/283) est fusionnée; elle ajoute les modes de lecture seule `approved-claim` et `admin-approval`, mais la vérification authentifiée réelle attend encore le compte QA et la référence autorisée. [#285](https://github.com/takatakca/qmaps/pull/285) porte le paquet Android signé. Les PR #282 et #284 sont fermées comme supersédées.
- **Gouvernance :** `main` n'est pas protégée et aucun ruleset n'impose les contrôles CI.

### Exigence propriétaire — zéro Supabase : NON ATTEINTE
L'ordre #17 exige explicitement **aucune dépendance Supabase : ni base, ni auth, ni stockage, ni Edge Functions**. Le Node API/PostgreSQL est indépendant pour une partie des routes, mais l'application entière n'a pas été migrée :
- `ops/self-host/README.md` décrit encore une pile Coolify basée sur le modèle Supabase avec PostgreSQL, GoTrue, PostgREST, Storage, moteur de fonctions et Studio.
- Le reçu de déploiement Coolify de la journée consigne aussi `Classic — Edge` comme conteneur actif/sain et deux identités de test via GoTrue; la dépendance n'est donc pas seulement une note historique. Le statut exact de Storage/Studio doit être inventorié avant toute suppression.
- Le navigateur utilise encore le SDK Supabase : `supabase.auth` (ex. `src/hooks/useAuth.tsx`), `supabase.from` (ex. `src/hooks/useCollections.ts`, `src/hooks/useConversations.ts`), `supabase.storage` (ex. `src/components/media/BusinessMediaUploader.tsx`) et `supabase.functions.invoke` (ex. `src/pages/MerchantBilling.tsx`).
- Les fonctions de paiement et d'intégration restent sous `supabase/functions/`. Le Node API autonome ne remplace donc pas encore toutes les dépendances client, marchand et administrateur.
- Conclusion : QMAPS n'a pas de projet Supabase SaaS visible dans l'organisation connectée, mais la pile Supabase auto-hébergée et le SDK restent dans le chemin d'exécution. Ne pas déclarer « zéro Supabase » ni retirer la pile avant migration et tests de remplacement.

### Parcours client, commerçant et paiement
- **Client public :** annuaire, recherche, catégories, filtres et ouverture de fiches vérifiés en lecture seule. Les parcours authentifiés et les fonctions historiques du SDK restent partiels.
- **Commerçant :** certaines lectures et éditions QA Classic ont été prouvées. L'approbation administrateur et le cycle complet d'une fiche revendiquée sur le Node API indépendant ne sont pas acceptés.
- **Stripe :** Checkout, portail et webhook renvoient encore `503 provider_not_configured`. Ces handlers sont toujours des Edge Functions Supabase. Il faut les porter vers l'API QMAPS autonome, puis effectuer une recette Sandbox isolée avec événement signé, reçu, rejeu, portail, annulation et isolation. Aucun paiement réel.

### Applications et boutiques
- **Android :** #281 vérifie le certificat du AAB signé de référence et rejette les entrées non signées. Le rejet Amazon du 26 novembre était causé par un APK debug. Le run #49 a terminé sans artefact signé parce que la clé du propriétaire manque dans GitHub Actions. La PR #285 est ouverte; elle fait échouer explicitement un run de release sans cette clé et ajoute l'APK release signé pour Amazon.
- **Google Play :** dossier interne/brouillon; tableau 6/12, production inactive, formulaire de confidentialité non soumis. La rétention des termes de recherche dans les journaux proxy/CDN reste à vérifier.
- **Amazon :** soumission précédente non publiée; nouvelle version signée requise.
- **iOS :** build simulateur et build iPhone non signé; aucun IPA signé/TestFlight ou test sur iPhone physique prouvé.

### Supabase SaaS et facture
- L'organisation connectée est au forfait Pro et contient cinq projets actifs : FESTI ICE, TAKATAK User Official Dashboard V1, TAKATAK STAGING, takatak-foodhub et ALKAO. Aucun projet QMAPS n'est visible.
- La facture CUTWYR-00021 de **71,42 $** a été payée le 7 novembre 2026; elle couvre le forfait Pro, l'usage et les taxes des cinq projets listés, sans poste QMAPS. Aucun autre courriel de facturation Supabase après le 7 novembre n'a été trouvé.
- L'ancien projet QMAPS cloud n'est pas accessible dans cette organisation. Aucune résiliation distincte n'est prouvée. Ne suspendre aucun des cinq projets actifs.

### Priorités
1. **P0 — Zéro Supabase réel :** inventorier et remplacer Auth, requêtes PostgREST, Storage et Edge Functions par l'API QMAPS et un stockage maîtrisé; supprimer le SDK du navigateur et retirer la pile Supabase auto-hébergée seulement après migration vérifiée.
2. **P0 — Propriétaire/admin :** confirmer les rôles et lectures avec les comptes QA existants autorisés; aucune écriture métier en production. Revendication, approbation, édition et nettoyage sur pile jetable.
3. **P0 — Paiement :** porter Stripe vers l'API autonome et valider tout le cycle dans un Sandbox isolé. Les trois réponses 503 bloquent la facturation marchande.
4. **P1 — Android :** obtenir le AAB Play et l'APK Amazon signés, vérifier empreintes/digests, installer sur appareil physique, puis soumettre séparément.
5. **P1 — iOS :** obtenir l'équipe Apple et le profil, signer l'IPA, tester sur appareil, puis TestFlight/App Store.
6. **P1 — Confidentialité :** vérifier la rétention des paramètres de recherche dans les logs avant la déclaration Play.
7. **P1 — Gouvernance :** protéger `main` et exiger les trois contrôles GitHub avant fusion.
8. **P1 — Clôture :** sign-off propriétaire, support et surveillance des 72 premières heures.

Aucun secret n'est consigné ici. Aucun paiement, migration destructive ou changement de production n'a été exécuté pendant cette reprise.

---

# QMAPS — File de tâches priorisée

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

## État des CI — 16 octobre 2026
- Dernière modification fonctionnelle validée : `731ba7a9e7f6b0288f8699bb8b1089259343778c`, CI [38943539936](https://github.com/takatakca/qmaps/actions/runs/38943539936) **success**.
- **Priorité P0 inchangée :** issue #6. La migration de lecture des catégories et les migrations antérieures ne sont pas actives dans la base QMAPS tant qu'un administrateur autorisé ne les a pas installées et vérifiées.

## Contrôle des lectures RLS — 16 octobre 2026
- P0 : **code ajouté, migration en attente** `supabase/migrations/20261016180000_private_business_category_visibility.sql`. Interdire l'énumération publique des catégories associées aux fiches inactives ; tester les droits anonyme/propriétaire/autre commerçant/admin sur QMAPS avant d'activer.
- La politique du propriétaire pour les modifications reste en place. Ne pas déployer la migration sur un projet Supabase différent.

## Recherche et création — 16 octobre 2026
- Livré en code : états de chargement/erreur de la recherche par nom, rejet des réponses asynchrones périmées et blocage des doubles soumissions. Recette réseau et E2E sur QMAPS réel à exécuter.

## Reprise du 16 octobre 2026
- **Fait en code, CI à confirmer :** persistance des modifications aux brouillons marchands repris ; ajout et suppression des catégories avec vérification de la liste réellement sauvegardée.
- **Vérification restant à faire :** test réel Supabase avec plusieurs catégories, déconnexion/reprise, erreurs RLS et publication conditionnelle. Cible Supabase QMAPS non disponible ; voir issue #6.
- **Production :** toujours non démontrée.



## Actualisation du 15 octobre 2026
- **Code corrigé :** isolation des rôles Auth, vérification d'autorisation de la route marchande, véritable saisie de ville, contrôle CI du `workflow_dispatch` et syntaxe YAML du déploiement SSH.
- **À vérifier :** CI du dernier `main` (parent de cette relève : `2af6db645918c457b3972c6bed50b5c641d81290`), puis tests UI et SQL avec comptes réels.
- **Blocage P0 :** issue #6 — accès au vrai projet Supabase QMAPS `ldvkebjfuldnemfdoted`, hébergement/docroot, secrets de production et HTTPS; aucun nouveau projet payant ne doit être créé.
- **Publication :** workflow SSH reconnu par GitHub, mais `skipped`. Aucune preuve de version déployée.



## Statut faisant autorité — 14 octobre 2026
- **Dernier code `main` :** `328d8918a8cf6dccb249425628d5411d128b3f6e`, CI run [38624571461](https://github.com/takatakca/qmaps/actions/runs/38624571461) à revérifier.
- **CI verte la plus récente confirmée :** `f774e0af`, [run 38624432519](https://github.com/takatakca/qmaps/actions/runs/38624432519).
- **Priorité bloquante extérieure P0 :** issue [#6](https://github.com/takatakca/qmaps/issues/6) (hébergeur, DNS, accès au vrai projet Supabase QMAPS, migrations et secrets). Ne pas confondre le code CI validé avec un lancement.
- **Priorités de recette P0 :** tests SQL de modifications interdites des notes/stats/modération, tests d'isolement inter-commerces (avis/campagnes/facturation), reprise de brouillon avec catégorie/role, Stripe/webhook et géolocalisation, empreinte `qmaps-release.json` après publication.
- Les états ci-dessous reflètent des livraisons **en code uniquement** tant que les validations de production restent bloquées.


Toutes les tâches doivent être validées par des preuves, non par une déclaration.

| Priorité | État | Tâche | Critère de réussite |
|---|---|---|---|
| P0 | CODE ÉCRIT, CI À VÉRIFIER | Bloquer le transfert d'un abonnement d'un commerce à un autre pendant une requête et ne pas déguiser les erreurs Stripe/Supabase en forfait gratuit | Tests React de race et erreur, checkout bloqué, montants et dates fictifs supprimés |
| P0 | CODE À VALIDER EN CI | Empêcher un déclenchement manuel SSH de publier sans CI réussie pour le SHA exact et refuser les chemins distants dangereux | Test workflow vert, variable d'activation toujours désactivée, production inchangée |
| P0 | CODE À VALIDER EN CI | Neutraliser les rôles obsolètes lors d'un changement de compte et refuser l'accès commerçant si l'upsert rôle ou la lecture échoue | Test React simulant deux sessions, refus de privilège périmé, retry visible |
| P0 | CODE VALIDÉ EN CI, PROD À VÉRIFIER | Vérifier TypeScript explicitement dans GitHub Actions, sans se limiter au build Vite | `bun run typecheck` passe sur HEAD et ne révèle aucune anomalie |
| P0 | CODE ÉCRIT, CI À CONTRÔLER | Achever la propagation des sélections propriétaires vers messagerie, optimisation, catégories services et publicité sponsorisée | Tous ces parcours utilisent le commerce actif et refusent un ID non possédé |
| P0 | CODE ÉCRIT, CI À CONTRÔLER | Propager le choix multi-entreprises à tous les écrans marchand, paiement compris, avec sélection par utilisateur validée côté Supabase | Choix conservé et lecture des photos/menu/billing de la bonne entreprise, aucun accès cross-merchant |
| P0 | CODE VALIDÉ EN CI, PROD À VÉRIFIER | Sélectionner plusieurs entreprises dans le portail, préserver la sélection après édition, isoler les avis par entreprise | Tests unitaires verts, bouton de sélection visible pour plusieurs entreprises, aucun résultat d'un ancien commerce après changement |
| P0 | CODE ÉCRIT, MIGRATION BLOQUÉE | Empêcher un auteur d'avis de changer sa modération, les compteurs de réactions, l'auteur ou le commerce visé | `supabase/migrations/20261014231000_guard_review_moderation_integrity.sql` appliquée, écritures non admin refusées et actions administrateur permises |
| P0 | CODE ÉCRIT, MIGRATION BLOQUÉE | Verrouiller le statut propriétaire vérifié et les agrégats des avis contre les UPDATE/INSERT commerçant | `supabase/migrations/20261014230000_protect_business_verification_and_rating_integrity.sql` appliquée sur QMAPS ; RLS refus marchand + écriture admin et rafraîchissement de note vérifiés |
| P0 | BLOQUÉ — issue #6 | Identifier l'hébergement réel de qmaps.ca, DNS/SSL, répertoire web et version en ligne | Domaine accessible en HTTPS, empreinte/version déployée vérifiée |
| P0 | TERMINÉ EN CODE, MIGRATION BLOQUÉE | Fermer les contournements par INSERT : faux lien TAKATAK, réponse d'entreprise falsifiée, attribution d'entreprise à un autre utilisateur | Migration `supabase/migrations/20261014210000_guard_inserts_and_business_owner_assignment.sql` appliquée après les précédentes, tests SQL RLS en environnement autorisé |
| P0 | TERMINÉ EN CODE, MIGRATION BLOQUÉE | Sauvegarder les nouvelles fiches commerçantes en brouillon privé, ne les rendre publiques qu'après publication confirmée | Aucun commerce nouveau actif avant dernière étape ; publication contrôlée par propriétaire et vérification SQL |
| P0 | TERMINÉ EN CODE, MIGRATION BLOQUÉE | Corriger l'insertion commerçant RLS `is_claimed=false` et supprimer la localisation Montréal par défaut lorsque les coordonnées sont inconnues | Migration `supabase/migrations/20261014220000_nullable_business_coordinates_no_fallback.sql` appliquée, nouveaux commerces sans coordonnées valides enregistrés sans faux point |
| P0 | BLOQUÉ — issue #6 | Vérifier le projet Supabase `ldvkebjfuldnemfdoted` et appliquer les migrations du 11 et du 14 octobre dans l'ordre | Sauvegarde contrôlée, migrations listées, requêtes RLS/tenant vérifiées |
| P0 | BLOQUÉ — issue #6 | Installer les secrets côté serveur et déployer les Edge Functions TAKATAK + réponse commerçant + fonctions Stripe mises à jour | Tests réels signés, propriétaire correct, cross-tenant interdit, Stripe fonctionne |
| P0 | CODE COMPLET, ACTIVATION BLOQUÉE | Activer le workflow SSH si le site utilise réellement SSH/Apache avec dossier isolé et secrets GitHub | CI success → transfert réel → HTTP et SHA déployé vérifiés |
| P1 | CODE VALIDÉ EN CI, PROD À VÉRIFIER | Remplacer la création directe d'une fausse fiche « Mon entreprise » par le formulaire réel et diriger le propriétaire vers son tableau de bord | Le raccourci n'insère aucun commerce fictif ; aucun statut revendiqué attribué silencieusement |
| P1 | CODE VALIDÉ EN CI, PROD À VÉRIFIER | Nettoyer le portail commerçant des horaires 24 h, rabais et badges fictifs ainsi que des boutons inactifs | La fiche affiche ses propres données ou un état non configuré ; actions actives ; tests rouges si retour d'éléments inventés |
| P1 | CODE VALIDÉ EN CI, PROD À VÉRIFIER | Demander explicitement la ville des fiches créées par un utilisateur au lieu d'utiliser Montréal par défaut | Le formulaire exige ville et adresse et transmet la vraie ville dans la requête |
| P1 | CODE VALIDÉ EN CI, PROD À VÉRIFIER | Rendre fonctionnels le filtre de note, « Lire plus » et l'ajout de photo depuis les avis publics ; retirer les compteurs et boutons fictifs | Filtre et texte étendu changent visiblement, clic photo mène au vrai formulaire |
| P0 | CODE ÉCRIT, CI À CONTRÔLER | Reprendre une fiche commerçante privée après interruption, contrôler les catégories et empêcher la publication incomplète | Récupération du brouillon, catégorie réellement enregistrée, erreurs visibles et publication uniquement après vérification |
| P0 | CODE ÉCRIT, CI À CONTRÔLER | Corriger les avis commerçants en échec réseau : ne pas présenter zéro avis, permettre un nouvel essai, bloquer les avis du mauvais commerce dans l'aperçu | Erreur explicite et retry, aucune fuite d'affichage inter-entreprise |
| P0 | CODE ÉCRIT, CI À CONTRÔLER | Empêcher les réponses réseau publicitaires obsolètes de révéler des campagnes d'une autre entreprise, et afficher les erreurs SQL | Les requêtes périmées sont rejetées, les campagnes sont filtrées selon l'entreprise chargée, la panne ne devient pas « aucune campagne » |
| P1 | CODE ÉCRIT, CI À CONTRÔLER | Remplacer le simulateur publicitaire non persistant par les campagnes réelles, statuts et budgets visibles seulement par leur propriétaire | Liste issue de sponsored_campaigns, aucune fausse campagne active ou performance inventée |
| P1 | CODE ÉCRIT, CI À VÉRIFIER | Retirer de l'écran d'avis commerçants les affirmations sans source sur le classement automatique et remplacer les boutons inertes | État vide exact, vrai lien vers édition, test React du formulaire de réponse |
| P1 | CODE ÉCRIT, CI À CONTRÔLER | Corriger les routes Avis, Confidentialité, Conditions, Support et Paramètres du menu commerçant | Les liens pointent vers des routes présentes dans App.tsx et ouvrent le bon onglet |
| P1 | CODE ÉCRIT, CI À VÉRIFIER | Rendre fonctionnelles recherche/FAQ/support au lieu de boutons inertes | Filtre questions, réponses accessibles et liens vers vrais écrans et contact, tests unitaires |
| P1 | CODE ÉCRIT, CI À VÉRIFIER | Retirer les prix, témoignages, statistiques et fausse confirmation de formulaire de Guest Manager | Écran honnête d'indisponibilité, contact réel, aucun prix facturé ni demande simulée |
| P1 | BLOQUÉ PAR SERVICE / SPÉCIFICATION | Construire réellement Guest Manager (réservation, horaires, contrôle d'accès, confirmations, paiement éventuel) | Backend choisi et autorisé, migrations, Edge Functions, tests E2E de réservation et disponibilité |
| P1 | CODE ÉCRIT, CI À VÉRIFIER | Retirer les promotions/CTA fictifs et les réglages sans sauvegarde | Écran exact d'indisponibilité, liens vers fonctions réellement disponibles, aucun prix inventé |
| P1 | À CONSTRUIRE AVEC BACKEND | Publication réelle de campagnes « Bouton d'action » personnalisées avec droits, prix, état et attribution | API, RLS, validation, facturation fournisseur, tests E2E et publication effective |
| P1 | À FAIRE | Vérification mobile/tablette, Google Maps, inscription, avis, profils, paiements, suppression de compte, alertes et parcours marchand | Rapport de recette avec preuves et erreurs corrigées |
| P1 | À FAIRE | Contrôler les anciennes URLs et courriels `qmaps.app`, dépendances historiques Lovable et remplacer sans régression | Services et courriels fonctionnels ; aucune dépendance indispensable laissée sans solution |
| P1 | À FAIRE | Réviser avertissements RLS, déclencheurs privilégiés et logs d'accès des services | Audit sécurité et tests d'isolement |
| P2 | À FAIRE | SEO serveur pour pages entreprises et sitemap dynamique sans données privées | Robots/canonical valides, indexation publique vérifiée |

Liens : [PROJECT_STATUS.md](PROJECT_STATUS.md), [DEPLOYMENT.md](DEPLOYMENT.md), [AGENT_HANDOFF.md](AGENT_HANDOFF.md). La vérification des résultats GitHub Actions est obligatoire après chaque push.

CI dernière version de code : `23aa06e4e38dafc8be6cf30e59eddf426cf533ac`, https://github.com/takatakca/qmaps/actions/runs/38615907405 (success). Les validations de production restent ouvertes dans [issue #6](https://github.com/takatakca/qmaps/issues/6).
