QMAPS — 2026-12-11 — ouverture de tranche conformité boutiques. Notes WORKLOG et Drive relues. Inspection en lecture seule des politiques, fermeture de compte et candidats natifs. Aucun compte modifié, aucune soumission, aucun déploiement, aucune fusion. Preuves CI distinctes du LIVE.

## Résultats
- Politique de suppression : référence de domaine historique résiduelle, procédure Classic distincte de la procédure PostgreSQL. Contradiction documentaire sur messages privés (suppression versus conservation pour contrepartie). Ne pas modifier les engagements sans vérifier le backend et la politique publique servie.
- Manifeste Android source : INTERNET uniquement, allowBackup=false, usesCleartextTraffic=false. Ne prouve pas le manifeste fusionné du paquet signé.
- CI native 48147859924 : 2/2, archive iOS non signée 16210925317, cinq artefacts disponibles selon contrôle précédent. Signature et boutiques non certifiées.
- Lecture Info.plist au chemin supposé : 404, emplacement réel à identifier. Aucun nouveau reçu HTTP LIVE ni état console boutique obtenu. Reste : comparer politique servie, comportement backend et déclarations boutiques, inspecter manifeste fusionné et archive iOS, vérifier les candidats signés et appareils physiques. Aucun compte modifié, aucune soumission, aucun courriel, reset, achat, déconnexion, fusion ou déploiement. NON FINALISÉ LIVE.

## Reprise 15 h HNE
Comparer les deux backends de fermeture, corriger uniquement les faits démontrés sur cette branche documentaire. Aucun compte ni production modifiés.

## Clôture de la tranche fermeture et boutiques
Migrations 003/017 et test server/test/closure.sql inspectés : fermeture indépendante protégée, références liées bloquantes, effacement identité et accès, conservation audit. Classic : changement de statut ne prouve pas effacement Auth ; script support cité non retrouvé. Corrections documentaires 1dc1e0ba32c42ab3495c32fa36e1b980d9475235 et 9e9116570a9a47a95b50e1a6a119c6d9d381aa8a. Page publique source bilingue contient deux liens de fermeture et prévoit conservation des messages pour les participants ; aucune preuve HTTP LIVE nouvelle. iOS project.pbxproj : Info.plist généré, bundle ca.qmaps.mobile, version 1.0.0 build 4, iPhone/iPad, catégorie travel. Recherche PrivacyInfo.xcprivacy sans résultat, absence non certifiée. Reste : inspection archive effective, manifeste fusionné Android, déclarations boutiques, validation responsable de politique, preuve effacement Classic et traitement des liens PostgreSQL sur pile jetable. Aucun test nouveau exécuté, aucune modification applicative, aucun compte modifié, aucune soumission, fusion, déploiement, déconnexion, achat ou courriel. NON FINALISÉ LIVE.

## Reprise 16:53 HNE — ChatGPT
Tests de fermeture sur données fictives uniquement, garde Classic et conformité native. Aucun merge ni déploiement.

### Point intermédiaire — ChatGPT
Test synthétique de référence UUID ajouté ff9fd1e40b9d2b4719b6fd9bf76c9af04d485aa5 ; garde UI Classic 7fd17c5ff1a73620bea0b5c77bf032788754a25e. Non exécutés à ce stade. La garde UI ne protège pas les appels directs à la base ; une preuve serveur est encore nécessaire.

### Clôture — ChatGPT, 11 décembre 2026
## Brouillon déclarations boutiques — NON SOUMETTRE
Apple: https://developer.apple.com/app-store/app-privacy-details/ et https://developer.apple.com/app-store/review/guidelines/ ; Google: https://support.google.com/googleplay/android-developer/answer/13327111 et https://support.google.com/googleplay/android-developer/answer/10144311. Compte créé dans app : oui selon parcours source ; demande de fermeture : prévue, exécution réelle non certifiée. URL candidate https://qmaps.ca/account-deletion-policy, accès HTTP non confirmé. Inventaire à confirmer par inspection des binaires et backend : identifiants de compte, profil, contenu utilisateur (avis, photos, messages), favoris, diagnostics, données de paiement éventuelles et prestataires. Ne pas déclarer absence de collecte, partage ou suivi sans preuve. Vérifier chiffrement en transit, rétention, suppression effective, SDK et API à motif obligatoire Apple, manifeste de confidentialité, liens in-app. Aucun formulaire console soumis. — ChatGPT, 11 décembre 2026
Test SQL et garde UI committés, aucun workflow push retourné pour 7fd17c5, aucun test exécuté. Prochaine étape : CI isolée via PR brouillon sans fusion après vérification des workflows, tests Classic et garde serveur avec preuve d'effacement, inspection binaires et URLs publiques. Aucun paiement, signature cryptographique, compte réel, fusion, déploiement, soumission ni courriel. NON FINALISÉ LIVE.

## Reprise — ChatGPT, 11 décembre 2026
Audit des workflows PR : CI loopback, PostgreSQL Compose jetable et parcours Classic sur runner isolé. Le workflow natif est filtré par chemins et ne signe pas en PR ; la CI indépendante contient un essai cryptographique de fixture locale, sans clé de distribution. Vérifier déclencheur déploiement avant ouverture PR. Aucun compte réel.

### Reprise — ChatGPT, 11 décembre 2026
Recherche PR par branche : zéro résultat. Audit CI précédent relu. Nouvelle tentative de PR brouillon uniquement, sans fusion ni déploiement.

### Pendant et clôture — ChatGPT, 11 décembre 2026
PR brouillon #396 créée, ouverte, non fusionnée, SHA initial dab855c476a42d69a5fb43a01cfcf172e7485d19. Deux lectures des workflows PR ne retournent aucune exécution à ce stade. Test closure.sql relu : transaction rollback et UUID fictifs. Aucun résultat SQL/runtime nouveau. URL publique account-deletion-policy inaccessible depuis outil HTTP, sans preuve de panne. Prochaine étape : récupérer les runs de #396 au SHA courant, examiner les jobs et corriger les échecs sur la branche uniquement. Aucun merge, déploiement, achat, reset, déconnexion, signature de production ou courriel. NON FINALISÉ LIVE.

### Rectificatif CI — ChatGPT, 11 décembre 2026
La seconde lecture a bien retourné trois runs en cours sur dab855c : 48898730818 PostgreSQL, 48898730820 merchant/guest, 48898730865 CI. La mention précédente de deux lectures vides est erronée. Aucun résultat terminal encore attesté. Le commit de notes suivant change le HEAD : contrôler aussi les runs du SHA courant avant certification.

### Reprise CI — ChatGPT, 11 décembre 2026
Deux séries terminales : PostgreSQL et merchant/guest réussis, CI générale échouée au test. Runs HEAD 0dd71c5 : 48899048732, 48899048720, 48899048713. Diagnostic en cours, sans fusion ni déploiement.

### Correction CI — ChatGPT, 11 décembre 2026
Deux séries PostgreSQL et merchant/guest réussies ; CI générale 251 fichiers réussis, un fichier échoué, cinq scénarios Classic utilisaient encore le bouton Complétée retiré. Correction 3ac91cbd7757dd33a33da1637d3c61b8d6b25b31 : transition Refusée pour les tests de reçus, nouveau test absence de finalisation non vérifiée et affichage historique. Résultat correctif non encore certifié. Prochaine étape : contrôler CI du correctif et du HEAD documentaire, vérifier garde serveur Classic. Aucun merge, déploiement, achat, reset, déconnexion ou courriel. NON FINALISÉ LIVE.

### Reprise 19:18 HNE — ChatGPT, 11 décembre 2026
CI correctif 48901932226 réussie, HEAD 3cfe062 trois workflows réussis 48903368922, 48903369029, 48903368868. Audit garde serveur Classic à suivre, sans fusion ni déploiement.

### Ouverture garde Classic — ChatGPT, 11 décembre 2026
Migration additive proposée : attestation privée réservée au rôle postgres, absence Auth vérifiée, transition completed protégée, identité du dossier immuable, historiques conservés. Tests uniquement pile CI jetable. Aucun déploiement.

### Migration Classic et tests — ChatGPT, 11 décembre 2026
Migration additive cd1ac71c5b4f58824575246297de2127eb7f7096 ; tests transactionnels fictifs 4f68fc8616585a9b7982b7c3c1e7fa06b920c2e2 ; intégration full-stack CI f5f6371f762f7fb2ae9e49d88b2f9afcae197c12. Contrôle absence Auth, attestation privée, identité immuable, refus sans attestation et mise à jour dossier complété. Le test historique pré-migration et les appels directs sous rôle authentifié restent à renforcer. Aucun résultat terminal encore certifié. Aucun merge, déploiement, compte réel, achat, reset, déconnexion ou courriel. NON FINALISÉ LIVE.

### Reprise — ChatGPT, 11 décembre 2026
HEAD b655e09 : Classic attestation réussie 48914443309, CI réussie 48914443290, standalone échoué 48914443257 (upgrade rollback réussi). Diagnostic et renforcement des tests sur PR 396 uniquement.

### Reprise compatibilité — ChatGPT, 11 décembre 2026
Écritures interrompues absentes. Correction additive standalone et tests isolés uniquement.

### Pendant et clôture — ChatGPT, 11 décembre 2026
Migration 051 8619b4b : standalone et merchant réussis (48926406010, 48926405906), CI générale 48926405926 en cours au dernier contrôle. Tests Classic renforcés : rôle authenticated administrateur fictif 6348231586cf8e7aff93421eafd057e03ea0b2a7 ; dossier historique simulé 3de9e48e488d5440e5085f5bcc46cdc693cea7ef (trigger suspendu uniquement dans transaction fixture jetable puis réactivé). Ce dernier ne constitue pas un test réel de mise à niveau pré-migration. Prochaine étape : résultats terminaux du SHA de tests et HEAD documentaire, vérifier reçu attestation standalone et véritable upgrade historique. Aucun merge, déploiement, achat, reset, courriel ou compte réel. NON FINALISÉ LIVE.

### Reprise — ChatGPT, 11 décembre 2026
8619b4b : trois workflows réussis. 3de9e48 et ed32fd9 : CI et standalone réussis, merchant échoué. Diagnostic et tests isolés uniquement.

### Pendant et clôture — ChatGPT, 11 décembre 2026
CI #1086 et trois workflows 8619b4b réussis ; 3de9e48 et ed32fd9 merchant échoué syntaxe dollar quoting ligne 14, autres réussis. Correctif cddbbf5cca4869bcbca6f3382b81e282dc846847 ; reçu standalone explicite 6e196ab733c48f91bfb59dab4ebffa31143675dc ; vrai scénario historique CI 59b19019c7c85e697ec030fe1c451f664c950007 installe prédécesseur fa6ec47 puis insère dossier fictif et applique migrations sur même pile jetable. Résultats nouveaux non certifiés. Prochaine étape : contrôler trois workflows du SHA 59b1901 et HEAD documentaire, corriger éventuels échecs. Aucun merge, déploiement, achat, reset, courriel ou compte réel. NON FINALISÉ LIVE.

### Clôture validation — ChatGPT, 11 décembre 2026
Résultats terminaux confirmés sur SHA PR c7108d6659654da5122ba478b6467537e6aa4bc8 : CI #1094 48930371095 success, PostgreSQL #946 48930371083 success (upgrade-rollback et standalone), Marchands #958 48930371146 success (verify et full-stack, Verify Classic closure attestation success). Le test receipt explicite est intégré au server/test/closure.sql et Classic testdb; scénario historique réel utilise worktree fa6ec47 puis dossier fictif avant application migration. Revue SQL migration 051 : schéma/table privés, fonctions et trigger avec noms pleinement qualifiés et search_path pg_catalog, pas d'exemption globale; attestations créées par qmaps_finish_closure après delete Auth et avant completed. PR #396 ouverte draft, non fusionnée, HEAD c7108d6659654da5122ba478b6467537e6aa4bc8. CI certifiée sur branche, production non vérifiée : aucun déploiement ni accès Coolify, pas de preuve HTTP/DB LIVE. Reste : revue humaine de la migration, approbation Matt pour fusion et opérateur Coolify pour déploiement/backup/health production; ensuite tests LIVE non destructifs et audit complet des fonctionnalités restantes. Aucun courriel, achat, compte modifié, déconnexion, secret consulté, fusion, déploiement ou SQL production. NON FINALISÉ LIVE.

### Reprise et clôture — Matt 23:56 EST / ChatGPT, 12 décembre 2026
Relecture préalable effectuée : PR #396 et notes GitHub + Google Drive. HEAD PR confirmé 88691b82277722940981895e815ab771499a0380, PR ouverte, draft=true, merged=false. CI sur CE HEAD : CI run 48933226755 success (lint-test-build job 150500307782 success), Marchands/Classic 48933226753 success, PostgreSQL indépendant 48933226758 success. Le SHA précédent c7108d6 a également 3/3 réussis (CI 48930371095, PostgreSQL 48930371083, merchant 48930371146). Revue lecture seule : ops/self-host/install.sh applique les migrations Supabase via ledger/checksum; server/db/90-qmaps.sh appelle ensuite server/db/apply-upgrades.sh qui applique server/db/upgrades/051-closure-erasure-attestation.sql sous advisory lock et ledger. Le workflow historique installe fa6ec47 sur volume CI jetable, crée un dossier completed fictif avant migration, applique les migrations courantes et vérifie conservation et absence de reçu rétroactif. Les tests receipt standalone et Classic passent dans les pipelines réussis. La migration Classic interdit insert/update vers completed sans attestation privée et vérification Auth absente; rôle authenticated ne peut accéder au schéma/table/fonction d'attestation. Aucune action sur données réelles. Aucun nouveau code applicatif requis par ce contrôle; pas de duplication ajoutée. Production reste non vérifiée : aucun accès Coolify ni preuve sauvegarde PostgreSQL, URL health/ready LIVE, déploiement ni smoke test. Blocage opérateur : accès/confirmation opérateur Coolify, sauvegarde avant déploiement, validation humaine Matt de la PR #396 et autorisation distincte de fusion/déploiement. Prochaine étape exacte : Matt examine et autorise explicitement PR #396; opérateur effectue backup et déploiement via Coolify, puis transmettre URLs/outputs de health/ready pour vérifications LIVE non destructives. Aucune fusion, aucun déploiement, aucun achat, aucun courriel, aucun changement compte/email, aucune déconnexion, aucun sign-in, aucun reset, aucun secret consulté. Certification 100% LIVE NON ACQUISE.
