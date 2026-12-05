## Point de situation effectif — 5 décembre 2026 (GitHub / production)
- GitHub `main` avant ce relevé : `3201780f0aadca10db94e70b660129fbce42cdc9`. Le contrôle indépendant de réclamation a été étendu à `api.qmaps.ca` et aux trois domaines web, le workflow manuel de vérification externe est activé.
- Scripts et workflow : `scripts/verify-live-routing.mjs`, `src/test/verifyLiveRouting.test.ts`, `.github/workflows/qmaps-production-readonly.yml`. Prise en charge CI des quatre catégories de tests (frontend, API PostgreSQL, parcours client/marchand, Stripe Edge) ; vérifier les runs du dernier commit.
- La dernière preuve **réelle** conservée dans `docs/qmaps-production-verification-2026-12-05.md` établissait un décalage de SHA côté web/API, des routes claim/manage `404`, un Stripe `503 provider_not_configured`. Aucune nouvelle publication n'est démontrée par cette modification de source.
- Bloqueur : accès authentifié au Coolify QMAPS Compose/API pour sauvegarde+migrations+publication; compte Stripe Sandbox QMAPS autorisé et Classic runtime pour vrais événements signés. Les appels directs depuis le runtime de chat ne résolvent pas le domaine; un contrôle externe via GitHub est prêt mais exige l'input du SHA **servi**.
- **Suivi exact :** [issue #266](https://github.com/takatakca/qmaps/issues/266). Pas de fausses confirmations de paiement ni de revendications administrateur.

# QMAPS — État du projet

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
