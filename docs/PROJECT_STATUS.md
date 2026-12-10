## Addendum — résultat du CI post-fusion #369 — 10 décembre 2026 — 17:18 EST (22:18 UTC)

- Le SHA de code fusionné #369 reste `1120eaaaaa0d18a0709f109bcfb47b9117101387`. Les commits de continuité ont ensuite avancé `main` jusqu'à `5bf12e72e8bd390b7c06bbf41df5d7af9facad63` (puis le présent addendum).
- **CI #48660057631 : échec confirmé** au premier essai. `bun run go:no-go:json` a renvoyé `NO-GO`, 3/4 étapes réussies. Launch checks, build et snapshot de release sont passés; l'étape `Tests` interne a résumé l'échec comme `Vitest failed suites: src/test/ownedWaitlistForm.test.tsx`. Dans ce job, lint, TypeScript, le premier step Test, Chromium loopback et Chromium launch avaient tous réussi. Le test Go/No-Go relance une seconde fois `bun run test`; aucune assertion détaillée n'a été exposée par le résumé du script. Ce seul constat ne démontre pas un défaut causé par #369.
- **Relance ciblée demandée :** `rerun_failed_workflow_run_jobs` a été acceptée. Au contrôle suivant, l'exécution #48660057631 était `queued`, sans résultat du nouvel essai. Ne pas marquer le CI comme vert avant son achèvement.
- **Autres workflows post-fusion :** [API/PostgreSQL #48660057643](https://github.com/takatakca/qmaps/actions/runs/48660057643) `success` (jobs standalone et upgrade/rollback); [marchand/invité #48660057753](https://github.com/takatakca/qmaps/actions/runs/48660057753) `success`.
- Les commits de notes sur `5bf12e7` ont eux-mêmes déclenché les runs push #48660790429 (CI), #48660790870 (API/PostgreSQL), #48660790358 (marchand/invité); tous étaient `queued` au dernier contrôle. Ils devront être relus sur leur SHA exact.
- **Décision actuelle : NO-GO automatisé en attente de rejeu.** Aucun correctif de test n'a été apporté sans reproduction ni environnement de checkout local; l'accès réseau de l'environnement ne résout pas `github.com`. Priorité : inspecter le résultat du rejeu et les runs des notes; si la même suite échoue de nouveau, reproduire sur un environnement disponible avant de corriger. Aucun déploiement LIVE ni courriel de fin.

---

## Point de situation réconcilié — 10 décembre 2026 — 17:13 EST (22:13 UTC)

**Décision : QMAPS n'est pas finalisé à 100 % et n'est pas déclaré LIVE-validé dans son ensemble.** Les travaux de code/CI ne remplacent pas les preuves de déploiement, de base, de comptes, de fournisseurs ou d'applications natives.

- **HEAD `main` :** `1120eaaaaa0d18a0709f109bcfb47b9117101387`, fusion de #369 à 22:13:29 UTC; PR #369 ajoute l'historique privé des avis et la migration additive 048.
- **Après fusion :** [CI #48660057631](https://github.com/takatakca/qmaps/actions/runs/48660057631) et [API/PostgreSQL #48660057643](https://github.com/takatakca/qmaps/actions/runs/48660057643) étaient `in_progress`; [parcours #48660057753](https://github.com/takatakca/qmaps/actions/runs/48660057753) était `success`. Les 127 tests Web ciblés/Chromium et essais PostgreSQL isolés décrits dans #369 sont les contrôles pré-fusion, pas la preuve d'un déploiement API.
- **Parent immédiatement antérieur `f1ccf9d601c53299532e1fd45181831d12a77f2e` :** trois workflows CI/API/merchant-guest réussis (#48650926022, #48650925977, #48650926197), dont les contrôles PostgreSQL jetables et upgrade-rollback. Ils ne certifient pas le registre de production.
- **Dernière observation publique consignée :** issue #17, commentaire [#7600900846](https://github.com/takatakca/qmaps/issues/17#issuecomment-7600900846), 2026-12-10 21:31:39 UTC (16:31:39 EST) : Web `f1ccf9d601c53299532e1fd45181831d12a77f2e` sur les deux domaines, API `8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396`; seules les lectures anonymes précises décrites dans le reçu ont été faites. L'API LIVE est donc antérieure à la fusion #369 selon le dernier reçu connu; migration 048 et nouvelles capacités ne sont pas attestées en production.
- **Ouvert et non repris ici :** #349 (collections, draft) et #347 (avis du portail marchand, draft). Garder les consignes d'autorisation de Matt; aucune fusion/écriture effectuée dans cette reprise.
- **Blocages actuels :** accès opérateur Coolify/Compose + shell DB et registre/sauvegarde-restauration LIVE; accès/secrets QA autorisés; compte et secrets Stripe Sandbox QMAPS et environnement de préproduction isolé; migration des autres consommateurs Classic (Auth/PostgREST/Storage/Functions) avant zéro-Supabase; clé Android QMAPS originale et chaîne iOS/boutiques/appareils réels; preuve de surveillance/SLA support et feu vert final du propriétaire. Google Drive non accessible via les connecteurs de cette session.
- **Contrôle frais impossible ici :** manifeste et santé refusés comme URL inaccessibles par l'outil Web; requêtes HTTP de l'environnement bloquées dès la résolution DNS. Aucun dispatch du workflow manuel de vérification publique disponible. Cette note ne prétend donc pas que `1120e...` est servi.
- **Effets de cette reprise :** réconciliation des scopes et mise à jour de la relève; pas de changement de production, de base, de secrets, de facturation ou de boutiques. Aucun achat/paiement. Pas de courriel de fin tant que toutes les preuves n'existent pas.

---

## Point vérifié — 6 décembre 2026 (production et limites de recette)

**Dernière publication contrôlée, 19:29:39–19:29:46 UTC :** les trois manifestes web servent `107485a1c57d08526eb2fdeda6958a30d523e11d`; l’API sert toujours `90e04de5c65450e5f9e55c6f43a79d50001c76dc`. Le module web reste `/assets/index-Czq4zQvb.js`. Ce nouveau SHA web n’est pas une livraison du backend.

**Backend Stripe intégré :** [PR #297](https://github.com/takatakca/qmaps/pull/297), fusion `107485a1c57d08526eb2fdeda6958a30d523e11d`, après quatre CI réussies sur `d4c582c5`. La recette HTTP, les permissions/reçus SQL, la mise à niveau/retour arrière et les imports/signatures Deno ont réellement passé en environnement jetable avec transport fournisseur simulé. Le service API public, l’application réelle de 021/022 et le cycle Stripe authentique restent des vérifications distinctes non réalisées. Les écrans et retours de facturation Classic restent à migrer; le code du backend ne clôture pas la cible zéro Supabase. [Reçu détaillé](qmaps-production-verification-2026-12-06.md).

Signé **ChatGPT — coordination Taktak**. Suivi canonique : [issue #17](https://github.com/takatakca/qmaps/issues/17). L’[issue #266](https://github.com/takatakca/qmaps/issues/266) est fermée comme doublon. Ce point remplace les états courants plus anciens conservés ci-dessous; il ne déclare pas le projet terminé à 100 %.

### Complément de publication — 19:02–19:04 UTC

Les PR [#295](https://github.com/takatakca/qmaps/pull/295) et [#296](https://github.com/takatakca/qmaps/pull/296) sont fusionnées après les trois suites CI de leurs heads exacts. Les trois manifestes web servent désormais `d94b357da028c876725425004eafaa0005781d34`; l’API relue reste `90e04de`. Le module `/assets/index-Czq4zQvb.js` est retrouvé dans l’index et dans un vrai rechargement navigateur. Fiche publique, page Messages, obligation de connexion avant recherche d’un destinataire et lien de retour sont vérifiés anonymement. Le correctif de réponse tardive entre comptes est reproduit et vérifié en tests isolés; aucun nouveau parcours de messagerie connecté LIVE n’est déclaré.

À 18:52 UTC, huit GET anonymes uniques ont aussi confirmé les routes originales claim/profile : `401` JSON `Connexion requise` sur l’API et les trois proxys. La nouvelle lecture d’abonnement reste distincte des anciennes routes rétablies. Voir le [reçu détaillé](qmaps-production-verification-2026-12-06.md).

La préparation du [backend Stripe indépendant](stripe-independent-api.md) ajoute le port Node/PostgreSQL et la migration 022 au code. Elle ne configure pas le fournisseur, ne bascule pas les écrans Classic et ne constitue pas un déploiement API ni une recette Sandbox. Les preuves ci-dessous restent attribuées à leur heure et à leur révision.

### Observations LIVE initiales du 6 décembre

| Composant | Résultat effectivement observé |
| --- | --- |
| Web | À 18:25 UTC, les manifestes de `qmaps.ca`, `www.qmaps.ca` et `qmaps.takatak.ca` répondent `200` JSON avec `f0ccc86698b19fd2c3ff80b899ca141cb05ce2e3`. |
| API indépendante | Le manifeste direct répond `200` avec `90e04de5c65450e5f9e55c6f43a79d50001c76dc`; les quatre routes de santé, directe et proxifiées, répondent `200` PostgreSQL. |
| Lecture d’abonnement propriétaire | À 18:27 UTC, `/places/{id}/billing/subscription` renvoie encore `404` sur l’API et les trois proxys, au lieu du refus anonyme `401` attendu. Livraison API `021` en attente; application de la migration `021` non vérifiée aujourd’hui. |
| Client authentifié par HTTP | Deux comptes QA existants, trois origines : six connexions normales, identité et lectures privées favoris/préférences réussies; six refus de console `403`, six déconnexions `204`, puis les six cookies expirés refusés en `401`. Aucun compte, rôle ou objet métier créé ou modifié. |
| Historique de revendications par HTTP | Second passage, sur l’origine canonique entre 18:39:44 et 18:39:52 UTC, avec les mêmes deux comptes : `/me/claims` et `/me/places` répondent `200` avec listes vides pour chacun; un mauvais contexte de compte est refusé en `409`. Les deux sessions sont fermées (`204`) et leurs cookies refusés (`401`); API `90e04` stable avant/après. Aucun couple propriétaire/fiche indépendant existant n’a été trouvé dans ces comptes; la lecture propriétaire positive reste non démontrée. |
| Classic, lectures HTTP distinctes | De 18:42:35 à 18:43:30 UTC (13:42–13:43 Toronto), deux comptes QA existants non administrateurs sont authentifiés; seul le propriétaire porte le rôle marchand. La fiche privée correspond exactement à son état de référence : propriétaire `1` ligne, tiers `0`, anonyme `0`. Abonnements et événements de facturation : `0` pour chacun des deux comptes. Les 17 requêtes (13 GET, 4 POST login/logout) donnent quinze `200` et deux `204`. Aucun nouveau compte, changement de rôle, mutation métier, appel fournisseur ni changement de configuration. |
| Navigation publique dans le navigateur | Suggestion « Plombiers » à Orléans cliquée, catégorie « Électriciens » sélectionnée, ville retirée sans perdre la catégorie, fiche ouverte et entrée de revendication conservant sa référence. L’état vide de la carte est vérifié; aucun marqueur géocodé ni envoi de revendication n’est validé par ce passage. |
| Stripe | À 18:36 UTC, les trois lectures anonymes de Checkout, portail et webhook renvoient `503 provider_not_configured`. Aucun paiement ni événement fournisseur n’est produit par ces lectures. |

Les deux passages de l’API indépendante totalisent huit sessions ouvertes et révoquées, sans mutation métier. Les deux sessions Classic, distinctes, ont reçu un logout local `204`, puis leurs jetons ont été supprimés; aucune invalidation instantanée des JWT d’accès n’est affirmée. La lecture Classic ne valide ni l’interface connectée, ni Stripe, ni un cycle de revendication.

Le module `/assets/index-CMUFgQq2.js` lu dans le navigateur correspond au module de l’index canonique. Les manifestes HTTP séparés, avant et après les sessions client, associent le web à `f0ccc866`; aucun SHA n’a été relevé dans le navigateur au moment exact de chaque clic. La preuve connectée du 6 décembre ci-dessus est HTTP; elle ne constitue pas un nouveau parcours navigateur connecté.

Reçus de cette reprise : `dec06/public-audit/manifest-health-receipts.json`, `dec06/public-audit/subscription-route-receipts.json`, `dec06/auth-client/client-readonly-receipts.json`, `dec06/auth-client/claim-history-readonly-receipts.json`, `dec06/classic-readonly/classic-readonly-receipts.json`, `dec06/public-browser-receipts.json` et `dec06/public-audit/stripe-and-web-index-receipts.json`. L’ancien constat de `404` sur claim/manage est remplacé par le [reçu daté du 5 décembre](qmaps-production-verification-2026-12-05.md); les quatre `404` frais ci-dessus concernent la nouvelle lecture d’abonnement. Le contrôle complet de 44 routes n’a pas été rejoué pour ce point.

### Source, applications natives et accès

- Les PR [#292](https://github.com/takatakca/qmaps/pull/292), [#293](https://github.com/takatakca/qmaps/pull/293) et [#294](https://github.com/takatakca/qmaps/pull/294) sont fusionnées; aucune PR n’était ouverte au début de cette reprise. Les trois suites CI, PostgreSQL/API et parcours marchand/visiteur réussissent sur `f0ccc866`.
- Le [run natif 47655387613](https://github.com/takatakca/qmaps/actions/runs/47655387613) a réussi le build Android, le vérificateur de paquet et le parcours émulateur. Son échec est l’étape de signature, qui refuse l’absence de clé de téléversement du titulaire. Le job iOS réussit; cela ne prouve ni un IPA signé, ni TestFlight, ni une publication en boutique. Il s’agit de reçus CI, distincts de la production.
- Le navigateur local connecté n’est pas accessible dans cette conversation. Le navigateur cloud atteint le formulaire de connexion Coolify. Aucune session d’hébergement utilisable : aucun déploiement API ni migration exécutés par cette reprise. Le registre physique PostgreSQL n’a pas été relu aujourd’hui; l’application de la migration `021` reste non vérifiée. Cette dépendance du propriétaire est mise de côté conformément à l’ordre du 6 décembre.
- L’approbation administrateur, la gestion propriétaire complète, le cycle Stripe authentique, la cible zéro Supabase et les boutiques restent **non acceptés**. Aucun changement de rôle, paiement, résiliation ou action réservée au propriétaire n’est effectué. Les lectures client ne suffisent pas à valider ces objectifs.

### Historique — premier relevé du 5 décembre 2026, remplacé ci-dessus

- GitHub `main` avant ce relevé : `3201780f0aadca10db94e70b660129fbce42cdc9`. Le contrôle indépendant de réclamation a été étendu à `api.qmaps.ca` et aux trois domaines web, le workflow manuel de vérification externe est activé.
- Scripts et workflow : `scripts/verify-live-routing.mjs`, `src/test/verifyLiveRouting.test.ts`, `.github/workflows/qmaps-production-readonly.yml`. Prise en charge CI des quatre catégories de tests (frontend, API PostgreSQL, parcours client/marchand, Stripe Edge) ; vérifier les runs du dernier commit.
- À ce premier point historique, les preuves établissaient un décalage de SHA côté web/API, des routes claim/manage `404` et un Stripe `503 provider_not_configured`. Les reçus ultérieurs conservés dans `docs/qmaps-production-verification-2026-12-05.md` remplacent le constat claim/manage; ne pas le présenter comme l’état du 6 décembre.
- Bloqueur : accès authentifié au Coolify QMAPS Compose/API pour sauvegarde+migrations+publication; compte Stripe Sandbox QMAPS autorisé et Classic runtime pour vrais événements signés. Les appels directs depuis le runtime de chat ne résolvent pas le domaine; un contrôle externe via GitHub est prêt mais exige l'input du SHA **servi**.
- **Suivi de ce relevé historique :** [issue #266](https://github.com/takatakca/qmaps/issues/266), depuis fermée comme doublon de l’[issue #17](https://github.com/takatakca/qmaps/issues/17). Pas de fausses confirmations de paiement ni de revendications administrateur.

# QMAPS — Historique des états du projet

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

## Validation des corrections du 16 octobre 2026
- `731ba7a9e7f6b0288f8699bb8b1089259343778c` — CI [38943539936](https://github.com/takatakca/qmaps/actions/runs/38943539936) **success**. Contrôles lint, types, tests, build et Go/No-Go exécutés.
- Brouillons réenregistrés et catégories réconciliées, recherche nom fiable et anti-double soumission, migration SQL limitant la lecture des catégories des fiches non publiées.
- **Toujours pas un lancement production :** base QMAPS et domaine non accessibles, workflow SSH `skipped`. Vérification du site et déploiement à suivre via [issue #6](https://github.com/takatakca/qmaps/issues/6).

## Confidentialité des brouillons — 16 octobre 2026
- Migration `supabase/migrations/20261016180000_private_business_category_visibility.sql` en dépôt. Remplacement d'une lecture publique trop large des associations `business_categories` par un filtrage actif/propriétaire/admin. **Pas appliquée en production**.
- Le test `src/test/privateBusinessCategoryVisibility.test.ts` décrit le contrat attendu. Validation SQL avec vrais profils RLS à exécuter uniquement dans le projet Supabase QMAPS autorisé.



## Avancement au 16 octobre 2026
- Base validée : `8ed5f49dcdb73f042abf8425728b15582e559280` sur `main`, CI [38805071219](https://github.com/takatakca/qmaps/actions/runs/38805071219) **success**.
- Correction ajoutée : brouillon commerçant modifié réellement enregistré avant photos ; catégories retirées vraiment supprimées et état exact relu en base. Tests de régression ajoutés, nouvelle CI à contrôler.
- **Production non vérifiée :** aucun déploiement QMAPS autorisé, ni preuve de santé Supabase QMAPS / HTTPS qmaps.ca. Voir [issue #6](https://github.com/takatakca/qmaps/issues/6).



## État au 15 octobre 2026 — reprise technique
- GitHub `main` : code de cette reprise poussé, dernière révision avant l'état `2af6db645918c457b3972c6bed50b5c641d81290`. La CI auth est vérifiée verte au SHA `f61a32f5` (run 38803826151) et la CI avec validation de YAML au SHA `7126d0df` (run 38804537975). Les commits ultérieurs demandent leur propre vérification.
- Sécurité : permission `admin/merchant` liée à l'identité de session, réponses de rôles obsolètes rejetées, contrôle de l'écriture de droits avant navigation commerçant ou publication d'une fiche.
- Qualité : la ville de l'inscription commerçant n'est plus automatiquement « Montréal » ; plus de promesse photographique chiffrée non étayée.
- Déploiement : protection CI obligatoire sur lancement manuel, chemin SSH réduit à une racine spécifique, analyse syntaxique YAML en CI.
- **Production réelle : toujours non prouvée.** Cible Supabase QMAPS inaccessible depuis la connexion, domaine HTTPS non accessible depuis l'outil, SSH désactivé. Ne pas présenter les migrations ou fonctions comme installées.



## Appels à l'action promotionnels — 15 octobre 2026
L'ancien éditeur CTA simulait un rabais et permettait des choix non persistés. Il a été remplacé par un état d'indisponibilité clair et des liens vers les fonctions réellement câblées. L'implémentation du véritable système CTA publicitaire reste **inachevée** et dépend de la plateforme de publication/paiement autorisée.



## Guest Manager — 15 octobre 2026
Le formulaire qui affichait faussement « demande envoyée » et les chiffres/tarifs/témoignages non vérifiés ont été supprimés. Le produit Guest Manager est marqué comme non disponible et n'a pas de moteur de réservation actif. Son développement complet reste une tâche bloquée par les exigences et services réels ; cette correction ne constitue pas un lancement.



## Sécurisation facturation — 15 octobre 2026
Protection de la sélection d'entreprise dans le chargement des abonnements, erreurs explicites et refus d'un paiement pendant l'incertitude du statut. Suppression des montants et dates d'échéance fictifs. Livraison en code, tests réels Stripe non exécutés (accès QMAPS absent).

## Correction interface — 15 octobre 2026
L'interface des avis commerçants ne présente plus de politique de classement non étayée ni de boutons inertes, et renvoie le commerçant vers l'édition réelle de sa fiche. Test React ajouté. Les vérifications de production restent bloquées par issue #6.



## État de reprise faisant autorité — 14 octobre 2026, fin de session
- **Repository et branche :** `takatakca/qmaps`, `main`.
- **Dernier commit de code poussé :** `328d8918a8cf6dccb249425628d5411d128b3f6e`, récupération de brouillon marchand et contrôle du rôle professionnel avant publication.
- **CI dernière version confirmée avant celui-ci :** `f774e0af203026e1f4b0dec172bcd87baf65f8c7`, GitHub Actions run [38624432519](https://github.com/takatakca/qmaps/actions/runs/38624432519) : succès. CI de `328d8918` déclenchée dans [38624571461](https://github.com/takatakca/qmaps/actions/runs/38624571461), résultat à revérifier à la prochaine lecture.
- **Code intégré depuis la dernière reprise :** deux migrations additives de sécurité (vérification propriétaire / agrégats de notes ; modération des avis / anti-falsification), sélection multi-entreprises étendue aux sous-écrans et à la facturation, tableau publicitaire alimenté par `sponsored_campaigns`, protection des réponses réseau périmées, gestion d'erreurs des avis et reprise de brouillon onboarding.
- **En production : NON vérifiée.** Les nouveaux fichiers SQL ne sont **pas appliqués**, les nouvelles Edge Functions **non confirmées déployées** sur QMAPS, le workflow SSH est `skipped` et la résolution/SSL de `qmaps.ca` n'est pas établie dans l'environnement disponible.
- **Blocages réels :** absence d'accès au projet Supabase `ldvkebjfuldnemfdoted` (permission refusée), host/docroot/secret de déploiement QMAPS inconnus. Ne pas publier sur un autre site ni migrer un autre projet.
- **Suivi P0 :** [issue #6](https://github.com/takatakca/qmaps/issues/6). Une CI verte ou un rapport Go/No-Go de build **ne remplacent pas** la preuve d'une livraison en ligne.

Les sections suivantes documentent l'historique des travaux précédents et restent utiles, mais le présent état prévaut en cas de divergence.


Dernière mise à jour : 2026-10-14. Dépôt : `takatakca/qmaps`, publication GitHub : `main`.

## Architecture vérifiée
- React 18, TypeScript, Vite, Tailwind, shadcn/ui ; Supabase Auth, PostgreSQL/RLS et Edge Functions ; Stripe pour les abonnements.
- QMAPS est une application autonome de l'écosystème GROUPE TAKATAK. TAKATAK coordonne l'identité maître et le routage des besoins R2F. Les entreprises ne doivent accéder qu'à leurs données.
- Les PR #2–#5 ont été fusionnées : typage/lint, adaptation R2F via HMAC, association à un espace TAKATAK, réponses aux avis, protection des fichiers d'environnement.
- Une interface commerçant existe ; la sélection multi-entreprises, le rafraîchissement des avis, la vérification des horaires réels et la suppression des actions fictives ont été améliorés.
- L'onboarding exige des données réelles, respecte le statut de revendication non vérifié et garde un brouillon privé jusqu'à publication explicite. Les avis publics ont filtre par note et développement du texte.
- Suivi GitHub P0 de la production : [issue #6](https://github.com/takatakca/qmaps/issues/6).

## Validation technique
- **Dernier commit de code testé avant la présente relève :** `23aa06e4e38dafc8be6cf30e59eddf426cf533ac`.
- **GitHub Actions CI réussie sur ce SHA :** https://github.com/takatakca/qmaps/actions/runs/38615907405 — lint, TypeScript typecheck, tests Vitest, contrôles de lancement, build et GO/NO-GO.
- Contrat TAKATAK Deno validé sur les modifications des fonctions serveur précédemment poussées. Chaque nouveau commit doit avoir sa CI vérifiée séparément.
- Aucune preuve de tests fonctionnels complets en environnement QMAPS réel n'a été trouvée.

## Production
- Domaine cible : `qmaps.ca`. Le 14 octobre 2026, la résolution DNS n'a pas réussi depuis l'environnement d'inspection et le navigateur distant n'a pas pu atteindre le site. Cela ne prouve pas une panne globale, mais **aucun déploiement n'a été vérifié**.
- `.github/workflows/qmaps-ssh-deploy.yml` : pipeline préparé, volontairement ignoré tant que `QMAPS_DEPLOY_ENABLED=true` et les secrets SSH/environnement ne sont pas configurés.
- Projet Supabase du code : `ldvkebjfuldnemfdoted`. Il n'est pas présent parmi les projets accessibles dans la connexion Supabase disponible au 14 octobre 2026 ; base et Edge Functions non vérifiées en production.
- Nouvelles migrations de sécurité en code : verrouillage des badges vérifiés et moyennes commerçants, des champs de modération et de la réattribution des avis. **Non appliquées/confirmées dans QMAPS réel**.
- Migrations du 11 octobre (association TAKATAK / réponse commerçant) et du 14 octobre (guards UPDATE puis INSERT et coordonnées sans valeurs fictives) : **code en dépôt, application en production non confirmée**.

## Verdict de livraison
**Code intégré et CI vérifiée sur le dernier commit de code `23aa06e4` ; publication fonctionnelle 100 % NON démontrée.** Suivre [TASK_QUEUE.md](TASK_QUEUE.md), [AGENT_HANDOFF.md](AGENT_HANDOFF.md), [DEPLOYMENT.md](DEPLOYMENT.md) et [DECISIONS.md](DECISIONS.md). Ne pas confondre un GO issu du build avec un GO opérationnel.
