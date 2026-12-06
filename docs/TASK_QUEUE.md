## État courant — après PR #281 et #283, 5 décembre 2026, 20:00 EST

Source de vérité : issue [#17](https://github.com/takatakca/qmaps/issues/17), reçus #7448747507 et #7448781444.

- **Main** : `5072b88a9025ad088ca257f31d1422bd273b8613`; Web `5072b88a9025ad088ca257f31d1422bd273b8613`; API indépendante `90e04de5c65450e5f9e55c6f43a79d50001c76dc`. Deux réseaux ont réussi les 44 contrôles publics et les routes privées anonymes renvoient 401 JSON.
- **#283 fusionnée** : lectures `approved-claim` et `admin-approval` en lecture seule, 68 tests ciblés et trois workflows réussis. La preuve positive en production reste bloquée faute de compte QA autorisé et de référence existante déjà approuvée; ne rien créer pour la fabriquer.
- **Android/iOS run #49, tentative 2** : compilation, vérificateur, Android émulateur et iOS simulateur réussis. L’AAB code 4 demeure non signé car le secret de téléversement n’est pas configuré dans le runner GitHub. L’archive de demande de signature et son AAB ont été vérifiés; la signature doit être réalisée par le service QMAPS `qmaps-signing` existant, puis le résultat final doit repasser le vérificateur avant boutique.
- **Google Play** : distribution interne seulement; dernier état documenté 6/12, production inactive. **Amazon** : soumission 45154611 à corriger; aucun accusé de réception d’un bundle signé. **Apple** : pas d’IPA signé ni de reçu TestFlight/App Store.
- **Stripe** : aucun compte QMAPS Sandbox n’est exposé dans la connexion actuelle; seul un compte live d’un autre projet est disponible. Ne pas l’utiliser. Aucun paiement ni test Checkout QMAPS effectué; endpoints toujours 503 `provider_not_configured`.

### Actions restantes, sans doublons

- [ ] Produire l’AAB signé de la compilation 4 via le service `qmaps-signing` existant; vérifier signature de tous les fichiers, SHA-256 final et certificat avant tout dépôt.
- [ ] Installer l’APK de test sur un appareil Android physique et consigner le modèle, l’OS et le parcours; l’émulateur ne remplace pas cette preuve.
- [ ] Obtenir la signature Apple/provisioning du propriétaire, produire un IPA, l’installer sur un iPhone autorisé et consigner TestFlight/App Store séparément.
- [ ] Terminer les tâches Play restantes et obtenir un reçu explicite avant toute publication publique; corriger Amazon séparément et attendre son reçu.
- [ ] Exécuter les deux modes #283 seulement si les secrets QA existants et le reçu de revendication approuvée sont disponibles; sinon conserver le blocage sans créer de compte/demande.
- [ ] Obtenir l’accès explicite au compte QMAPS Sandbox pour la recette Checkout/webhook isolée; ne jamais utiliser un compte live partagé.
- [ ] Garder Supabase de transition, les sauvegardes et tous les abonnements/projets non QMAPS intacts jusqu’à validation documentée du remplacement complet.

---

## État courant vérifié — 5 décembre 2026, 19:40 EST

Source de vérité opérationnelle : [issue #17](https://github.com/takatakca/qmaps/issues/17), en particulier le [reçu de production #280](https://github.com/takatakca/qmaps/issues/17#issuecomment-7448559236). Les anciens points #266 sont historiques; #266 est fermé comme doublon.

### Production et dépôt
- **GitHub main :** `a94bff8c2fba2b3408797a52de0c80f91b1e0a36`, commit signé et vérifié. PR [#280](https://github.com/takatakca/qmaps/pull/280) fusionnée.
- **Web :** les manifestes de `qmaps.ca`, `www.qmaps.ca` et `qmaps.takatak.ca` ont servi ce SHA à 19:34 (Montréal). Le filtre reconnaît Plombiers/Électriciens; le parcours Orléans et l'ouverture d'une fiche sont consignés dans le reçu #280.
- **API indépendante :** SHA `90e04de5c65450e5f9e55c6f43a79d50001c76dc`, distinct du SHA Web. Le contrôle en lecture seule a réussi **44/44** avant/après les vérifications, sur l'API directe et les proxys. La PR #280 est une correction Web; aucun nouveau déploiement API n'est requis par son diff.
- **CI du main courant :** CI, PostgreSQL/API indépendant et parcours base client/commerçant réussis : [CI](https://github.com/takatakca/qmaps/actions/runs/47588238735), [API/PostgreSQL](https://github.com/takatakca/qmaps/actions/runs/47588238753), [parcours](https://github.com/takatakca/qmaps/actions/runs/47588238657).
- **GitHub :** PR documentaire [#282](https://github.com/takatakca/qmaps/pull/282) ouverte pour cette relève; aucune PR applicative ouverte; issue #17 reste le ticket de suivi de production. La branche `main` n'est pas protégée et aucun ruleset n'est configuré; les contrôles verts ne sont donc pas imposés comme conditions de fusion.

### Client, commerçant et paiements
- **Client public :** recherche, annuaire, filtres de métiers, pagination et ouverture des fiches sont vérifiés en lecture seule. Les parcours authentifiés restent partiels; ne pas assimiler les tests isolés à une validation complète de production.
- **Commerçant :** les essais Classic antérieurs confirment certaines lectures et la persistance d'une édition QA. L'approbation administrateur et la gestion complète d'une fiche revendiquée sur l'API indépendante ne sont pas acceptées.
- **Paiements QMAPS :** Checkout marchand, portail et webhook répondent encore `503 provider_not_configured`. Aucun Checkout Sandbox authentique, événement signé, reçu persistant, rejeu ou annulation n'est prouvé. La recette doit rester dans un environnement de préproduction isolé.

### Applications natives et boutiques
- Le run natif [#46789083029](https://github.com/takatakca/qmaps/actions/runs/46789083029) a compilé Android et iOS et démarré les applications en émulateur/simulateur. Ses artefacts comprennent un APK de test, un AAB **non signé**, une app iOS simulateur et une app iPhone **non signée**.
- Google Play : distribution interne seulement selon les reçus antérieurs; production inactive, fiche publique Canada non trouvée et configuration de console incomplète. Ne pas déclarer une publication publique.
- Amazon : la soumission 45154611 est encore associée à l'ancien APK de test/version 1; aucune acceptation du bundle de production n'est consignée.
- Apple : aucune fiche canadienne trouvée; aucun IPA signé/TestFlight prouvé. Il faut une signature de distribution et un essai sur appareil physique pour chaque plateforme.

### Supabase et facturation
- L'organisation Supabase connectée est au forfait Pro et expose cinq projets actifs : FESTI ICE, TAKATAK User Official Dashboard V1, TAKATAK STAGING, takatak-foodhub et ALKAO. Aucun projet QMAPS n'est présent dans cette organisation.
- La facture CUTWYR-00021 de **71,42 $** a été payée le 7 novembre 2026. Elle couvre le forfait Pro, l'usage et les taxes des cinq projets listés; aucun projet QMAPS n'y apparaît. La recherche Gmail n'a trouvé aucun autre courriel de facturation Supabase après le 7 novembre. Ne pas suspendre ni supprimer l'un des cinq projets pour tenter de régler QMAPS.
- L'ancien identifiant de projet QMAPS n'est pas accessible dans l'organisation connectée; aucune résiliation QMAPS distincte n'est prouvée.

### File de travail
1. **P0 — Rôles :** terminer les lectures authentifiées avec les comptes QA existants et autorisés; aucun nouveau compte ni écriture de test en production. Réserver revendication, approbation, modifications et nettoyage à la pile jetable.
2. **P0 — Stripe :** obtenir l'accès au Stripe Sandbox QMAPS et à la préproduction isolée; configurer/valider Checkout, webhook signé, reçu, portail, rejeu et annulation. Tant que les trois endpoints restent à 503, la facturation marchande n'est pas prête.
3. **P1 — Android/iOS :** produire un AAB signé par le titulaire et un IPA signé, vérifier certificats/digests, installer sur appareils physiques, puis soumettre séparément aux boutiques.
4. **P1 — Confidentialité :** vérifier la rétention des termes de recherche dans les journaux CDN/proxy/PostgreSQL avant de déclarer leur traitement éphémère dans Google Play.
5. **P1 — Gouvernance GitHub :** protéger `main` avec PR requise et contrôles CI requis (CI, PostgreSQL/API, parcours client/commerçant).
6. **P1 — Lancement :** compléter le [sign-off propriétaire](final-owner-signoff.md), les contrôles support et le plan de surveillance des 72 premières heures.

Aucune écriture métier, transaction ou migration destructive n'a été exécutée pendant cette vérification. Aucun secret n'est consigné ici.

---

## Action P0 du 5 décembre 2026
- [ ] [Issue #266](https://github.com/takatakca/qmaps/issues/266) — livrer la version API courante puis vérifier les routes GET 401 au lieu de 404 et les vrais reçus Stripe Sandbox.
- [x] Code : contrôle de revendication direct et via proxies; nouvelle Action GitHub de vérification publique/authentifiée en lecture seule, déclenchement manuel sans secrets de prod obligatoires.
- [ ] Preuve externe et accès : Coolify QMAPS et compte Stripe Sandbox doivent autoriser le déploiement et les paiements de test; rien n'est déclaré LIVE avant contrôle.

## P0 — Contrôle indépendant des routes de revendication (5 décembre 2026)
- `scripts/verify-live-routing.mjs --claim-routes UUID` contrôle l'API PostgreSQL directe et les trois domaines QMAPS, pour différencier des routes proxifiées actives d'une image API périmée retournant 404.
- Regression : `src/test/verifyLiveRouting.test.ts`. Aucune preuve de livraison production : Coolify et Stripe requièrent authentification/accès vérifié, dernier contrôle public documenté signale API ancienne et Stripe 503.
- Base inspectée : `617757b8c40fef369918dd8ee2cb71385fafe5cc`. Le SHA du nouveau commit doit être lu depuis `main`.
- Prochaine action : vérifier CI, déployer l'API QMAPS autorisée après sauvegarde et état des migrations, lancer les contrôles SHA + 16 routes, puis recettes authentifiées et vrai webhook Stripe Sandbox.

> **Note du 2026-11-26 — Taktak** : Domaine hérité de l'ancienne version Lovable — la production est qmaps.ca depuis le rebuild ; adresses officielles en @qmaps.ca.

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
