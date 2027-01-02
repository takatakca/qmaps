2027-01-02 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | contrôler le refus motivé et la création de transferts avant et après lecture des files | 8 faux succès reproduits puis écartés sur la branche et l’assemblage, 201 tests réussis, confirmer la CI sous gel VPS2

2027-01-02 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | préserver les reçus de transfert et suspendre les écritures pendant une restauration partielle | 200 erreurs 500 et un transfert sans actualisation de date reproduits, 580 contrôles ciblés et 639 appels de transfert sur l’assemblage réussis, vérifier la CI sous gel VPS2

2027-01-02 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | conserver les reçus et suspendre les opérations de revendication dépendant de champs en cours de restauration | 218 erreurs 500 et une attribution sans mise à jour de date reproduites, 1 209 appels isolés conformes, confirmer l’assemblage et la CI sous gel VPS2

2027-01-02 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | vérifier le refus d’attribution concurrente dans le scénario de transfert du titulaire | échec CI reproduit puis 320 appels de transfert réussis sur la branche et 331 sur l’assemblage, reconfirmer les contrôles sous gel VPS2

2027-01-02 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | distinguer un conflit confirmé d’une réponse contradictoire pour le dépôt, le retrait et la décision de revendication | neuf échecs Web et deux refus sans code reproduits, 427 tests ciblés et 1 109 appels sur l’assemblage local réussis, vérifier Chromium et la CI sous gel VPS2

2027-01-02 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | relire la file après un conflit de création et montrer la demande concurrente sans la confondre avec le reçu | trois échecs reproduits puis 417 tests et Chromium à 390 et 1 100 px réussis, confirmer la CI et l’assemblage sous gel VPS2

2027-01-02 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | distinguer les 409 de création et de décision des transferts par un code propre à chaque opération et conserver le reçu en cas de doute | neuf échecs Web reproduits puis 417 tests et 1 162 appels locaux réussis, confirmer Chromium et la CI sous gel VPS2

2027-01-02 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | clore uniquement la vérification correspondant au reçu exact relu dans les décisions récentes et empêcher deux relectures concurrentes du même dossier | quatre échecs reproduits puis 355 tests ciblés réussis, vérifier Chromium et la CI sous gel VPS2

2027-01-02 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | empêcher une seconde décision sur une demande réaffichée après un statut positif et un reçu en 404 | quatre échecs reproduits, 351 tests ciblés et 575 sur les trois brouillons réussis, vérifier la CI et les deux formats dans Chromium sous gel VPS2

2027-01-02 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | préserver le reçu de décision quand sa lecture est limitée ou que la file des revendications disparaît | trois échecs reproduits puis 363 tests ciblés et 592 sur les trois brouillons réussis, confirmer la CI et la relecture dans Chromium sous gel VPS2

2027-01-02 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | distinguer une attribution annulée par un index unique du conflit de décision et rétablir la confirmation | deux 409 reproduits, 1 274 appels de recette et 360 tests Web réussis, confirmer la CI et la reprise dans Chromium sous gel VPS2

2027-01-01 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | vérifier les contraintes et index uniques qui conditionnent la prochaine attribution de fiche après restauration | deux archives divergentes refusées et deux témoins acceptés à 22 puis 76 migrations, confirmer la CI et les décisions en recette sous gel VPS2

2027-01-01 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | signaler une création ou décision de transfert annulée en base et renouveler la confirmation sans perdre la saisie | 14 réponses 400 reproduites, 440 appels de transfert et 407 tests Web réussis, confirmer la CI et la reprise sur les trois brouillons sous gel VPS2

2027-01-01 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | signaler les dépôts et décisions de gestion annulés par PostgreSQL et renouveler la confirmation sur la version relue | 14 erreurs 400 reproduites, 701 appels de revendication, 123 appels historiques et 282 tests Web réussis, confirmer la CI et la reprise avec nº 531 sous gel VPS2

2027-01-01 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | distinguer les retraits annulés par une contrainte SQL des écritures non tentées ou incertaines | 665 appels de revendication, 123 appels d’historique et 27 tests de retrait réussis, confirmer la CI et la reprise avec nº 531 sous gel VPS2

2027-01-01 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | vérifier les règles de retrait des demandes et des consultations dans les archives restaurées | neuf archives incompatibles écartées et quatre témoins acceptés en recette, confirmer la CI sous gel VPS2

2027-01-01 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | distinguer le retrait volontaire du refus administratif pendant la restauration du champ resolution_reason | 24 erreurs 500 et deux états de santé incorrects corrigés en recette, 667 appels réussis, confirmer la CI sous gel VPS2

2027-01-01 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | signaler un dépôt de revendication arrêté avant exécution sans invalider un reçu antérieur | 26 refus contrôlés et nº 35 vérifié sur deux comptes en recette, confirmer la CI sous gel VPS2

2027-01-01 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | préserver le suivi des revendications pendant une restauration partielle | 42 erreurs 500 et six faux 200 de santé corrigés en recette, retrait nº 35 confirmé après reconnexion, vérifier la CI sous gel VPS2

2027-01-01 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | préserver les reçus de transfert quand la file ou une table manque | 15 erreurs 500 et deux faux 200 corrigés en recette, 12 comparaisons du nº 35 conformes, confirmer la CI sous gel VPS2

2027-01-01 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | contrôler les index uniques autonomes des consultations après restauration | 15 écarts refusés et 4 références intactes ou renommées acceptées, retrait confirmé dans Chromium, confirmer la CI sous gel VPS2

2027-01-01 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | détecter une clé indisponible avant la prochaine consultation ou le prochain retrait nº 35 | huit erreurs 500 remplacées par huit refus 503, 20 comparaisons HTTP et SQL conformes, confirmer la CI sous gel VPS2

2027-01-01 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | vérifier les clés des reçus de gestion et de l’historique nº 35 après restauration | 13 archives altérées refusées, deux témoins et trois schémas antérieurs acceptés, confirmer la CI et la recette connectée sous gel VPS2

2027-01-01 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | vérifier après restauration les protections de la galerie et des avis lors d’une attribution | 15 écarts refusés, quatre schémas antérieurs acceptés et 13 comparaisons du nº 35 réussies, confirmer la CI sous gel VPS2

2027-01-01 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | attendre la décision de revendication ou de transfert avant de publier un avis et indiquer la gestion sur le reçu privé | 24 écritures vérifiées par version sur 075 et 19 comparaisons du nº 35, confirmer la CI sous gel VPS2

2027-01-01 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | empêcher le retour d’une ancienne couverture après changement de titulaire ou retour arrière de l’API | migration 074 et double transfert vérifiés, 16 écritures concurrentes et 19 comparaisons du nº 35 en recette, confirmer la CI sous gel VPS2

2027-01-01 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | protéger la couverture de galerie lors du transfert de gestion | quatre choix périmés annulés, 24 interruptions et treize comparaisons du nº 35 en recette, confirmer la CI sous gel VPS2

2027-01-01 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | refuser les inscriptions tardives et distinguer les interruptions avant inscription ou annulation | quatre courses et 36 interruptions vérifiées en recette, dix comparaisons du nº 35 stables, confirmer la CI sous gel VPS2

2027-01-01 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | protéger les réglages de liste et de réservations pendant un transfert | quatre écritures périmées annulées, 32 interruptions et dix comparaisons du nº 35 vérifiées, confirmer la CI sous gel VPS2

2027-01-01 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | protéger la décision de liste d’attente pendant un transfert de gestion | ancien titulaire refusé après attente sous verrou en Web et natif, reprise vérifiée avec le nº 35, confirmer la CI sous gel VPS2

2027-01-01 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | protéger la première publication pendant un transfert et vérifier le fil avant insertion | deux publications de l’ancien titulaire annulées en recette, 31 interruptions vérifiées et nº 35 stable, confirmer la CI sous gel VPS2

2027-01-01 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | vérifier les reçus de modification et de retrait des actualités après attribution | deux écritures sans relecture et deux faux 403 corrigés, transfert concurrent et nº 35 vérifiés en recette, confirmer la CI sous gel VPS2

2027-01-01 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | protéger le reçu du bouton d’action après attribution | insertion sans relecture et faux 403 reproduits puis corrigés sur HTTP Web et natif, nº 35 stable après transfert et retour arrière, confirmer la CI sous gel VPS2

2027-01-01 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | préserver les reçus de correction et de publication du menu après attribution | deux faux 404 reproduits puis corrigés sur HTTP Web et natif, nº 35 stable après transfert et retour arrière, confirmer la CI sous gel VPS2

2027-01-01 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | distinguer une création de brouillon de menu non tentée d’une interruption de lecture du reçu | reçu exact conservé en panne de création, contrôle Web et natif réussi, confirmer la CI sous gel VPS2

2027-01-01 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | conserver la lecture du statut d’activité pendant une interruption d’écriture après attribution | quatre attributions et deux transferts vérifiés, lecture 200 et modification 503 sur panne d’écriture, vérifier la CI sous gel VPS2

2027-01-01 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | distinguer les interruptions de lecture de la fiche et des préférences des écritures non tentées | 66 écarts corrigés sur HTTP Web et natif, contrôles du retrait et de la visibilité réussis en recette, confirmer la CI sous gel VPS2

2027-01-01 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | préserver la lecture du suivi et signaler les dépendances indisponibles sur les deux routes de santé | contrat no-store rétabli, liste d’attente, 42 interruptions et 96 contrôles de session vérifiés, confirmer la CI sous gel VPS2

2027-01-01 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | distinguer une interruption du catalogue ou du statut de revendication d’une perte de gestion | 60 lectures interrompues, 64 refus de session et reprise sur deux comptes vérifiés en recette Web et native, contrôler la CI sous gel VPS2

2027-01-01 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | reprendre les horaires, catégories, historique, commodités et attributs après interruption | 52 interruptions d’écriture et 22 de lecture sur neuf rubriques Web et natives, contrôler la CI sous gel VPS2

2027-01-01 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | reprendre la gestion des coordonnées et de l’adresse après interruption | 79 tests ciblés réussis et 28 interruptions sur profil, coordonnées et adresse en recette Web et native, vérifier la CI sous gel VPS2

2027-01-01 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | reprendre la gestion du profil après attribution et interruption | 14 interruptions d’écriture et 2 de lecture sur les contrats Web et natif, 222 tests ciblés réussis, vérifier la CI sous gel VPS2

2027-01-01 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | reprendre le retrait d’une revendication après interruption | 12 interruptions Web et natives et 325 tests ciblés réussis, reçu relu sans double retrait sur fiches visibles et masquées, vérifier la CI sous gel VPS2

2027-01-01 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | reprendre le dépôt de transfert et le reçu initial après interruption | 52 tests ciblés et reprise Web et native sur PostgreSQL isolé, dépôt unique et reçu retrouvé après navigation, vérifier la CI sous gel VPS2

2027-01-01 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | reprendre une décision de transfert ou la lecture de son reçu après interruption | 20 interruptions vérifiées sur PostgreSQL et reprise sans double envoi sous Chromium, contrôler la CI sous gel VPS2

2027-01-01 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | distinguer une décision non lancée d’une réponse perdue après attribution | 18 interruptions et 715 tests ciblés réussis, reprise explicite sous Chromium sans double décision, vérifier la CI sous gel VPS2

2027-01-01 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | conserver la référence de dépôt après perte de réponse et indisponibilité de la revendication | doublon reproduit puis évité en recette, 16 interruptions Web et natives et 708 tests ciblés réussis, vérifier la CI sous gel VPS2

2027-01-01 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | distinguer une interruption de lecture de la file ou du reçu d’une perte de rôle administrateur | 708 tests ciblés réussis, reprise Web et native sur PostgreSQL isolé, vérifier les contrôles sous gel VPS2

2027-01-01 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | distinguer une interruption du suivi des revendications d’une perte de session et vérifier la gestion dans les pages du demandeur | 607 tests ciblés réussis, reprise sur 22 demandes et nº 35 conservé après retrait et attribution, six ordres compatibles hors journal, suivre la CI sous gel VPS2

2027-01-01 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | distinguer une file de transferts indisponible du refus de rôle et vérifier la pagination | 310 tests ciblés réussis, 101 demandes et deux transferts successifs sans perte du nº 35, suivre la CI sous gel VPS2

2027-01-01 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | vérifier l’historique des décisions et le nº 35 après attribution et changement de nom | deux faux positifs corrigés, deux historiques administrateur isolés, six consultations et deux retraits conservés, 259 tests ciblés réussis, vérifier la CI sous gel VPS2

2027-01-01 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | signaler l’indisponibilité des reçus liés aux deux routes de santé et vérifier la reprise du nº 35 | quatre faux positifs corrigés, deux archives incomplètes refusées, 225 tests ciblés et 13 tests du registre réussis, confirmer la CI sous gel VPS2

2027-01-01 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | vérifier le rattachement du dépôt à son retrait après plusieurs revendications sur une fiche | deux faux positifs reproduits puis refusés, anciennes lectures préservées, 225 tests ciblés et 13 du registre réussis, vérifier la CI sous gel VPS2

2027-01-01 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | contrôler la consultation et le retrait nº 35 pour les deux comptes sur chaque origine de recette et refuser les doublons ou plus de 25 visites visibles | quatre faux positifs reproduits puis corrigés, 143 tests ciblés réussis, confirmer la CI sous gel VPS2

2027-01-01 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | éviter une confirmation de gestion périmée pendant la relecture du dépôt ou de la file après transfert | trois confirmations périmées reproduites puis refusées pendant trois transferts isolés, 128 tests ciblés et 132 intégrés réussis, suivre la CI sous gel VPS2

2027-01-01 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | vérifier les rôles de la console et les brouillons de menu après restauration | 10 archives altérées refusées, 2 témoins acceptés et 3 rôles relus sur base vierge, confirmer la CI sous gel VPS2

2027-01-01 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | distinguer la décision du droit de gestion après transfert et publier le droit actuel dans le suivi API | 2 échecs corrigés, 189 tests ciblés réussis et transfert validé en recette intégrée, vérifier la CI sous gel VPS2

2027-01-01 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | vérifier le reçu de revendication après retrait et nouveau dépôt | 13 échecs corrigés, 125 tests et trois parcours PostgreSQL réussis, contrôler la CI sous gel VPS2

2027-01-01 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | vérifier en lecture seule le reçu du dépôt approuvé, les neuf sections et le refus anonyme | trois refus mal validés corrigés, 114 tests et trois rôles sur deux domaines simulés réussis, confirmer la CI sous gel VPS2

2027-01-01 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | vérifier la création de fiches et les reçus par colonne avant et après restauration | six archives incomplètes refusées, droits équivalents et base historique acceptés, deux routes de santé et 38 tests réussis, confirmer la CI sous gel VPS2

2026-12-31 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | relire les droits après annulation d’une réponse concurrente | 5 échecs corrigés, 21 tests Node passés, transfert 403 et fiche modifiée 409 confirmés sous PostgreSQL, vérifier la CI sous gel VPS2

2026-12-31 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | comparer la version de l’avis avant la réponse du gestionnaire | deux écrasements reproduits, un seul PUT concurrent accepté en recette PostgreSQL, contrôler la CI sous gel VPS2

2026-12-31 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | vérifier le compte lors de la création historique et de la lecture du détail | 201 et 200 croisés reproduits puis 409 sans consommation du quota, deux parcours PostgreSQL et 39 tests passés, confirmer la CI sous gel VPS2

2026-12-31 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | valider les anciennes commodités de la fiche avant comparaison dans PostgreSQL | cinq erreurs 500 devenues 400, anciennes valeurs valides et horaires préservés, confirmer la CI sous gel VPS2

2026-12-31 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | préparer les archives altérées à partir de copies isolées de la restauration vérifiée après expiration des 12 minutes de CI | deux témoins acceptés, cinq écarts et deux échecs de préparation contrôlés, confirmer la CI complète sous gel VPS2

2026-12-31 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | vérifier les reçus de transfert restaurés et la persistance des retraits opposés nº 35 | trois archives altérées désormais refusées, cinq pertes simulées détectées par configuration, confirmer reprise PostgreSQL et CI sous gel VPS2

2026-12-31 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | refuser les notes spéciales tronquées et les versions d’horaires illisibles sans altérer les données héritées | cinq erreurs 500 devenues 400, deux suites API réussies, confirmer la CI sous gel VPS2

2026-12-31 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | aligner npm sur la CI pour la pagination des transferts de gestion | échec de la deuxième page reproduit puis 266 tests ciblés réussis, vérifier les contrôles et la recette sous gel VPS2

2026-12-31 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | invalider l’attribution au retour sur la console après un transfert dans un autre onglet, même en cas de réponse tardive | 5 échecs reproduits puis 401 tests ciblés réussis, confirmer la CI et la recette intégrée sous gel VPS2

2026-12-31 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | aligner le reçu de revendication, la file des transferts et le type des services commerçants sur la nº 531 après huit échecs et TS2345 | 293 tests ciblés réussis, vérifier les trois PR ensemble et les retraits nº 35 sous gel VPS2

2026-12-31 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | contrôler les fonctions de gestion restaurées après transfert, six écarts reproduits puis refusés et trois archives fidèles acceptées en recette | confirmer la CI et maintenir le gel VPS2

2026-12-31 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | refuser les liaisons de compte ambiguës du profil et des préférences, tester les anciens formulaires après transfert et la reconnexion nº 35 | confirmer les contrôles sous gel VPS2

2026-12-31 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | contrôler après restauration les politiques des fiches, avis, profils, actualités et catégories ainsi que la vue effective, neuf copies altérées refusées et deux sauvegardes conformes acceptées | suivre la CI sous gel VPS2

2026-12-31 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | préserver la relecture du refus sans rouvrir la demande et vérifier les règles de sécurité des préférences restaurées, 241 tests ciblés et trois archives altérées refusées | suivre la CI et maintenir le gel VPS2

2026-12-31 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | rendre les transferts compatibles avec 071 et relire les premières demandes après un changement de version ou de motif, 24 échecs reproduits puis 268 tests ciblés réussis | livrer la console compatible puis les migrations et l’API après levée du gel VPS2

2026-12-31 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | lier approbation et refus à la première revendication examinée, 21 conflits et trois attentes concurrentes vérifiés, neuf tests Web ajoutés | après levée du gel VPS2, publier la console et appliquer 072 avant l’API

2026-12-31 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | refuser les décisions de transfert périmées sous verrou, 8 conflits, 2 attentes concurrentes et compatibilité du test avec le retrait nº 528 vérifiés | appliquer la migration 071 avant l’API après levée du gel VPS2

2026-12-31 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | vérifier les contenus restaurés et les droits de publication après transfert, 13 écarts reproduits et détectés et 21 retraits de droits vérifiés | attendre la levée du gel VPS2, puis vérifier les deux domaines

2026-12-31 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | vérifier la session sur la fiche relue depuis une revendication et conserver le lien public | 18 lectures navigateur et natif, décisions et retrait validés en recette, suivre la CI sous gel VPS2

2026-12-31 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | retirer le bouton de vitrine des fiches masquées ou fermées définitivement sur le lien direct | tests API navigateur et natif, gestion et revendications réussis, suivre la CI sous gel VPS2

2026-12-31 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | aligner la visibilité des demandes sans historique et vérifier les règles après restauration | migration 070, contrats Web et natifs et 8 archives périmées vérifiés, suivre la CI sous gel VPS2

2026-12-31 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | aligner le lien direct et le catalogue sans dépendre du droit de lecture des avis | régression 403 corrigée, 102 avis et permissions vérifiés, suivre la CI sous gel VPS2

2026-12-31 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | aligner le suivi et le reçu administrateur sur la visibilité dans l’annuaire et refuser les paramètres de compte répétés sur les revendications | migration 069, 21 demandes et contrats natifs et Web vérifiés en recette, suivre la CI sous gel VPS2

2026-12-31 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | comparer les avis, les réponses et les règles de publication après restauration | dix archives altérées refusées et deux versions vérifiées, suivre la CI sous gel VPS2

2026-12-31 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | vérifier la visibilité de l’avis et attendre la fin du transfert avant de publier une réponse | migration 068, refus 403 et 404 validés en recette, suivre la CI sous gel VPS2

2026-12-31 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | masquer les noms hors annuaire dans l’historique privé des revendications, sans perdre les décisions ni la pagination | migration 067 et reçus vérifiés en recette, suivre la CI sous gel VPS2

2026-12-31 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | vérifier le catalogue complet proposé au titulaire après restauration, y compris les catégories non attribuées et leur ordre | copie intacte acceptée et sept altérations détectées, confirmer la CI sous gel VPS2

2026-12-31 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | refuser une approbation accompagnée d’un motif de refus | 149 requêtes de recette réussies, vérifier la CI sous gel VPS2

2026-12-31 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | vérifier les droits de consultation et de retrait des préférences après restauration | 20 archives et 2 comptes vérifiés en recette, confirmer la CI et maintenir le brouillon sous gel VPS2

2026-12-30 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | vérifier les lectures des fiches avant livraison et après restauration | 66 retraits de droits détectés et 12 archives altérées refusées en recette, contrôler la CI et conserver le brouillon sous gel VPS2

2026-12-30 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | vérifier les droits nécessaires aux reçus et à la gestion lors de la restauration | neuf archives altérées refusées, versions à 6 et 22 migrations restaurées, confirmer la CI et maintenir le brouillon sous gel VPS2

2026-12-30 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | vérifier les reçus de création après restauration pour éviter les doublons | sept archives altérées refusées en recette, confirmer la CI sous gel VPS2

2026-12-30 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | refuser le texte invalide avant création, modification du récit et inscription sur la liste | vérifier les reçus et les parcours connectés en CI sous gel VPS2

2026-12-30 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | détecter les droits manquants pour ouvrir une fiche, décider une revendication et gérer la file | vérifier les deux parcours de mise à niveau en CI et maintenir le brouillon sous gel VPS2

2026-12-30 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | contrôler les réglages d’accueil et le statut des demandes après restauration | vérifier la CI et maintenir le brouillon sous gel VPS2

2026-12-30 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | vérifier le verrouillage du reçu pendant le rechargement de la file administrative après navigation | confirmer la CI et maintenir le brouillon sous gel VPS2

2026-12-30 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | vérifier les rubriques commerçant, la visibilité des décisions et les reçus de transfert après restauration | confirmer la CI et maintenir le brouillon sous gel VPS2

2026-12-30 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | protéger les comptes, les reçus et la visibilité des demandes après restauration | contrôler la CI et maintenir le brouillon sous gel VPS2

2026-12-30 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | vérifier la disponibilité des fiches et le contenu visible des consultations après restauration | contrôler la CI et maintenir le brouillon sous gel VPS2

2026-12-30 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | refuser la disponibilité sans les droits de connexion, de session, de lecture des rôles et de la console | vérifier la CI et maintenir le brouillon sous gel VPS2

2026-12-30 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | refuser les restaurations qui changent les catégories des fiches gérées malgré des décomptes identiques | vérifier la CI et maintenir le brouillon sous gel VPS2

2026-12-30 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | refuser une restauration qui altère l’adresse ou le repère de la fiche gérée à décomptes constants | confirmer la CI et maintenir le brouillon sous gel VPS2

2026-12-30 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | accepter les adresses complètes en JSON échappé et protéger le repère si le texte est invalide après approbation | vérifier la CI et maintenir le brouillon sous gel VPS2

2026-12-30 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | retrouver les reçus exacts après retour arrière et reprise, distinguer retrait et nouvelle demande | surveiller la CI et conserver le brouillon sous gel VPS2

2026-12-30 | Codex | codex/qmaps-api-restore-readiness → PR #530 | PR #530 | vérifier le nom et la description des fiches gérées après restauration, même à décomptes constants | confirmer la CI et maintenir le brouillon sous gel VPS2

2026-12-30 | Codex | codex/qmaps-api-restore-readiness | recette PostgreSQL 17 isolée réussie | vérifier les revendications Unicode, les droits de gestion et la restauration des préférences #35 | attendre la CI et la levée du gel VPS2 avant toute fusion, puis vérifier les deux domaines

2026-12-20 | Codex | PR #500 | diagnostic réaligné sur #526 | préserver le journal des favoris et les critères de comparaison des SHA et du 401 JSON | vérifier la publication par la voie Coolify existante avant fusion

2026-12-20 | Codex | codex/qmaps-recover-stalled-bookmark-requests | défauts reproduits, 333 tests ciblés et Chromium autonome et Classic verts | reprendre les favoris après un contrôle, une écriture ou une relecture suspendus | confirmer la CI puis les versions Web et API servies

2026-12-20 | Codex | PR #500 | conflit WORKLOG résolu, 10 tests et 7 scénarios locaux réussis | intégrer #525 au diagnostic de production | maintenir le brouillon jusqu’aux preuves Web et API

2026-12-20 | Codex | codex/qmaps-merchant-publication-and-session-recovery | défauts reproduits, 225 tests ciblés verts | reprendre la connexion, la confirmation des actualités et la lecture des versions après une réponse incomplète | confirmer les contrôles puis relever les SHA publics

2026-12-20 | Codex | codex/qmaps-live-diagnostic-exact-web → PR #500 | base 448752e8 intégrée, diagnostic public à confirmer | Seules les réponses release validées comptent pour la convergence API. Sept scénarios locaux réussis. | Maintenir le brouillon jusqu’à confirmation du Web et des API.

2026-12-20 | ChatGPT | codex/qmaps-live-diagnostic-exact-web → PR #500 | contrôle relancé après #524 | Vérifier la version Web contre la base actuelle et les routes Collections sans modifier les critères | Conserver le brouillon tant que les preuves Web et API divergent.

2026-12-20 | Codex | codex/qmaps-live-diagnostic-exact-web → PR #500 | observations horodatées et diagnostic de production encore en échec | contrôler le SHA Web demandé, les refus des préférences et l’heure de chaque lecture publique | attendre les versions Web et API attendues avant fusion

2026-12-20 | Codex | codex/qmaps-standalone-recent-directory | blocage reproduit, 39 tests ciblés et recettes Chromium/PostgreSQL vertes | ouvrir les consultations récentes depuis la recherche autonome | confirmer la CI puis relever les versions servies

2026-12-20 | Codex | codex/qmaps-independent-directory-and-closure | défauts reproduits, 175 tests ciblés et recettes Chromium/PostgreSQL réussis | ouvrir l’annuaire autonome et relire la fermeture client après une réponse suspendue | confirmer la CI puis relever les versions servies

2026-12-20 | Codex | codex/qmaps-independent-claim-and-client-reviews | défauts reproduits, 363 tests ciblés et recettes Chromium/PostgreSQL réussis | ouvrir la fiche de revendication autonome et respecter la limite Unicode des avis client | confirmer la CI puis relever les versions Web et API servies

2026-12-20 | Codex | codex/qmaps-independent-browser-start | blocage reproduit, 99 tests et recettes Chromium/PostgreSQL vertes | démarrer le compte, la console, la fermeture et les avis marchands sans configuration Classic | confirmer les deux builds en CI et vérifier le Web servi
2026-12-20 | Codex | codex/qmaps-cover-confirmation-and-posts | trois défauts reproduits, 178 tests Web ciblés et recette PostgreSQL réussis | relire la couverture après une réponse suspendue et accepter l’édition des actualités Unicode avec leur version attendue | confirmer Chromium et la CI puis relever les versions Web et API servies

2026-12-20 | Codex | codex/qmaps-merchant-categories-history-recovery | défauts reproduits, 233 tests ciblés et recettes Chromium et PostgreSQL réussis | relancer les relectures de catégories, d’histoire, d’avis et de prise en charge, puis aligner la limite Unicode des réponses marchandes | confirmer la CI puis relever les SHA Web et API en production

2026-12-20 | Codex | codex/qmaps-merchant-listing-verification | défauts reproduits, 239 tests ciblés verts et recettes isolées | reprendre la visibilité publique, les commodités, les attributs et la disponibilité côté client, puis accepter les deux récits Unicode échappés | confirmer les contrôles puis relever les SHA Web et API en ligne

2026-12-20 | Codex | codex/qmaps-account-read-recovery | défauts reproduits, 242 tests ciblés et recettes Chromium et PostgreSQL réussis | rétablir les listes, la déconnexion, la lecture d’avis et le statut marchand, puis préserver les commodités héritées | confirmer la CI puis relever les versions Web et API en production

2026-12-20 | Codex | codex/qmaps-public-listing-read-recovery | défauts reproduits, 239 tests ciblés et recettes Chromium et PostgreSQL réussis | rétablir les lectures de fiche, de publication et de déblocage, puis préserver les notes d’horaire héritées | confirmer la CI et vérifier les SHA Web et API en production

2026-12-20 | Codex | codex/qmaps-waitlist-queue-recovery | défauts reproduits, 215 tests ciblés verts | rétablir les lectures de la file marchande et de l’annuaire, puis préserver les champs d’adresse hérités | confirmer la CI puis vérifier le Web et l’API en production

2026-12-20 | Codex | codex/qmaps-console-read-recovery | défauts reproduits, 177 tests ciblés et recettes Chromium et PostgreSQL réussis | reprendre les lectures de fermeture du compte et de la file administrative, puis aligner la création d’actualités sur les bornes Unicode de l’édition | confirmer la CI puis vérifier Web et API séparément

2026-12-20 | Codex | codex/qmaps-photo-removal-and-history | défauts reproduits, 230 tests ciblés et recette PostgreSQL réussis | vérifier le retrait d’une photo personnelle après une réponse perdue et enregistrer l’histoire du commerce sans écrêter la saisie Unicode | confirmer la CI puis vérifier séparément le Web et l’API en production

2026-12-20 | Codex | PR #512 | défauts reproduits, 265 tests ciblés et recettes Chromium et PostgreSQL réussis | reprendre l’accès au suivi et à la gestion, confirmer le réglage de liste d’attente et retirer une catégorie désactivée déjà assignée | confirmer la CI du vérificateur compatible et vérifier Web et API en production

2026-12-20 | Codex | codex/qmaps-verify-publication-consent | défauts reproduits, 73 tests ciblés et recette Chromium-PostgreSQL réussis | confirmer le consentement marchand du même compte après une réponse perdue, avec relance de la lecture | confirmer la CI puis le module Web servi

2026-12-20 | Codex | PR #510 | défauts reproduits, 78 tests ciblés et recette Chromium-PostgreSQL réussis sur deux comptes isolés | consulter les conversations QMAPS depuis Mon espace sans les marquer comme lues et reprendre la lecture après une panne réseau | confirmer la CI et contrôler le module Web servi

2026-12-20 | Codex | codex/qmaps-verified-read-recovery | trois défauts reproduits, 160 tests ciblés et recette PostgreSQL réussis | préserver le fil de messagerie, reprendre la disponibilité du menu après relecture et accepter le JSON échappé du profil d’un propriétaire approuvé | confirmer la CI et vérifier séparément Web et API en ligne

2026-12-20 | Codex | codex/qmaps-claim-listing-availability | défaut d’admissibilité reproduit, recettes HTTP et PostgreSQL réussies avec la migration 066 | bloquer les nouvelles demandes et approbations sur les fiches hors annuaire tout en gardant les reçus exacts | confirmer la CI du candidat et vérifier séparément la révision de l’API publique

2026-12-20 | Codex | codex/qmaps-management-confirmed-state | 224 tests ciblés et recette HTTP PostgreSQL réussis | préserver les décisions confirmées et les noms Unicode dans la liste d’attente, permettre de reprendre le brouillon du bouton d’action | confirmer Chromium et la CI avant fusion puis vérifier le Web servi

2026-12-20 | Codex | codex/qmaps-merchant-validation | deux défauts reproduits, 161 tests et recette API PostgreSQL verts | aligner la longueur Unicode des modifications d’actualité et la longueur encodée des sites web du commerçant | confirmer la CI avant fusion et vérifier les SHA en production

2026-12-20 | Codex | codex/qmaps-claim-management-recovery | huit régressions reproduites et 401 tests ciblés verts | relire les reçus de retrait et d’édition d’actualité après une réponse suspendue et recalculer l’année de fondation autorisée | confirmer les recettes isolées et la CI avant fusion

2026-12-20 | Codex | codex/qmaps-management-request-deadlines | cinq blocages reproduits et 145 tests ciblés verts | relancer la file et les reçus de transfert, puis relire les réponses aux avis après un envoi suspendu | confirmer Chromium et la CI puis vérifier le Web servi

2026-12-20 | Codex | codex/qmaps-claim-decision-history-deadline | deux blocages reproduits et 209 tests ciblés verts | relancer la lecture des décisions et de leur reçu exact après une réponse suspendue | confirmer la recette Chromium et la CI avant fusion

2026-12-20 | Codex | codex/qmaps-creation-post-deadline → PR #502 | 213 tests ciblés et recette Chromium-PostgreSQL réussis | relire la fiche créée après une réponse POST suspendue en conservant la clé de création | confirmer la CI avant fusion puis vérifier le Web servi

2026-12-20 | Codex | codex/qmaps-directory-identity-deadline | défaut reproduit et 81 tests ciblés verts | reprendre les recommandations et favoris après une lecture du compte suspendue | confirmer la recette et la CI avant fusion

2026-12-15 | Codex | codex/qmaps-recommendation-dismiss-deadline | deux blocages reproduits, 70 tests ciblés et recette Chromium-PostgreSQL verts | confirmer un retrait #35 après une réponse suspendue sans réécrire | confirmer la CI et le module Web servi

2026-12-17 | Codex | PR #479 | Pause Stripe et contrôles de récupération de main réunis | Vérifier CI et statut LIVE avant fusion.
2026-12-15 | Codex | codex/qmaps-paused-billing | candidat en revue, PostgreSQL jetable et dix tests Web verts | distinguer la pause Stripe vérifiée d’une résiliation dans la facturation de la fiche en conservant les dossiers historiques | vérifier la CI puis la préproduction Stripe Sandbox autorisée

2026-12-15 | Codex | codex/qmaps-merchant-recovery-2130 | deux blocages reproduits, 267 tests ciblés verts | retrouver le formulaire et relire le reçu exact de création après une lecture privée suspendue | confirmer Chromium-PostgreSQL, la CI et le module Web servi

2026-12-15 | Codex | codex/qmaps-recent-directory-read-deadline | quatre blocages reproduits, 62 tests ciblés et recette Chromium-PostgreSQL verts | relancer les consultations #35 quand une lecture ne répond plus | confirmer la CI et le module Web servi

2026-12-15 | Codex | codex/qmaps-transfer-decision-note | trois rejets reproduits, 223 tests ciblés verts | respecter la limite de 500 caractères Unicode de la note de décision normalisée | confirmer la recette Chromium-PostgreSQL, la CI et le module Web servi

2026-12-15 | Codex | codex/qmaps-review-history-deadlines | deux blocages reproduits, 73 tests et recette Chromium-PostgreSQL verts | rétablir Mes avis après une lecture ou une vérification de compte suspendue | confirmer la CI et le Web servi

2026-12-15 | Codex | codex/qmaps-workspace-account-retry | deux blocages reproduits et 297 tests ciblés verts | relire le compte vérifié à l’entrée et à la reprise d’une revendication | confirmer la recette Chromium-PostgreSQL et le module Web servi

2026-12-15 | Codex | codex/qmaps-billing-preflight-deadline | défaut reproduit, 5 tests et recette Chromium verts | rendre la lecture du compte récupérable avant la facturation sans envoyer de POST | confirmer la CI et le module Web servi

2026-12-15 | Codex | codex/qmaps-listing-report-deadline | trois blocages reproduits, 111 tests et recette Chromium-PostgreSQL verts | reprendre la lecture des signalements sans perdre le reçu confirmé | contrôler la CI et le module servi

2026-12-15 | Codex | codex/qmaps-console-read-deadlines | deux défauts reproduits et 289 tests ciblés verts | reprendre l’accès à la console et la vérification du même administrateur après une lecture suspendue | confirmer la recette Chromium, la CI et le module Web servi

2026-12-15 | Codex | codex/qmaps-subscription-read-deadline | défaut reproduit, 26 tests de lecture et de périmètre verts | rendre la lecture d’abonnement récupérable après un GET suspendu | confirmer la CI et le module Web servi

2026-12-15 | Codex | codex/qmaps-special-hours-deadlines | trois blocages reproduits, 103 tests ciblés et recette Chromium-PostgreSQL verts | reprendre la lecture et la sauvegarde des heures spéciales après une réponse suspendue | confirmer la CI et le module livré

2026-12-15 | Codex | codex/qmaps-claim-entry-recovery | deux défauts reproduits et tests ciblés verts | retrouver le lien privé de suivi après une lecture suspendue ou indisponible sur la fiche | confirmer la recette Chromium, la CI et le SHA servi

2026-12-15 | Codex | codex/qmaps-hours-recovery | quatre défauts reproduits, 100 tests et six recettes Chromium-PostgreSQL verts | rendre les heures marchandes récupérables après une réponse suspendue ou un refus de session | confirmer la CI et le module livré

2026-12-15 | Codex | codex/qmaps-withdrawal-after-session-refusal | deux défauts reproduits, 223 tests ciblés verts | rétablir le retrait après un refus de session et la relecture de la même demande encore en attente | confirmer la recette Chromium-PostgreSQL et la CI avant fusion

2026-12-15 | Codex | codex/qmaps-address-write-session | deux refus reproduits, 127 tests ciblés et quatre recettes Chromium-PostgreSQL verts | protéger le brouillon d’adresse et relire la fiche exacte après confirmation du compte | confirmer la CI et le module Web servi

2026-12-15 | Codex | codex/qmaps-address-unit-whitespace-pin | défaut reproduit, six cas PostgreSQL et 67 tests Web ciblés verts | préserver le repère lors d’une correction d’unité sur une adresse importée terminée par un espace insécable | confirmer la CI et le SHA servi par la voie autorisée

2026-12-15 | Codex | codex/qmaps-owner-write-session | quatre refus et une course reproduits, 174 tests et huit recettes Chromium-PostgreSQL verts | protéger les brouillons et borner la relecture après un refus de session à l’écriture | confirmer la CI et le module Web servi

2026-12-15 | Codex | codex/qmaps-address-deadlines | trois défauts reproduits, 121 tests et recette Chromium-PostgreSQL verts | borner les GET et PUT de l’adresse marchande, conserver le brouillon et retrouver le reçu sans nouvel envoi automatique | confirmer les contrôles GitHub et le module servi

2026-12-15 | Codex | codex/qmaps-qa-identities-before-role-reads | trois cas reproduits, 158 tests ciblés verts | vérifier les identités client, commerçant et administrateur avant leurs lectures métier sur chaque alias | confirmer la CI du contrôle de recette

2026-12-15 | Codex | codex/qmaps-transfer-paging-readiness | deux lacunes reproduites, recette PostgreSQL et 155 tests ciblés verts | contrôler la disponibilité de la file paginée des transferts et le refus privé du reçu de signalement | confirmer la CI et relever la réponse de l’API publiée

2026-12-15 | Codex | codex/qmaps-existing-withdrawal-receipt | 94 tests authentifiés, 59 tests de publication et recette PostgreSQL verts | relire le reçu de retrait exact avec les sessions client autorisées | vérifier les GET avec les sessions autorisées après la livraison API

2026-12-15 | Codex | codex/qmaps-profile-deadlines | deux blocages reproduits et corrigés en Chromium/PostgreSQL, 249 tests ciblés verts | borner les GET et PUT du profil marchand et relire le reçu sans rejouer l’écriture | confirmer la CI puis la publication Web autorisée

2026-12-15 | Codex | codex/qmaps-claim-withdrawal-release-proof | 59 tests ciblés verts, recette PostgreSQL 17 | vérifier le refus privé du reçu de retrait sur le SHA exact de l’API | confirmer la CI et les contrôles en ligne sur la livraison autorisée

2026-12-15 | Codex | codex/qmaps-exact-approved-claim-receipt | deux cas reproduits, 268 tests ciblés verts | conserver le reçu exact approuvé malgré une lecture de statut indisponible ou vide, et vérifier séparément l’accès courant | confirmer la recette Chromium et les contrôles GitHub avant fusion

2026-12-15 | Codex | codex/qmaps-superseded-claim-receipt | 146 tests ciblés et recette Chromium PostgreSQL réussis | garder la relecture du reçu d’un envoi incertain quand une autre attribution ferme le formulaire | vérifier la CI puis la livraison Web autorisée

2026-12-15 | Codex | codex/qmaps-observed-api-rollback | recette locale réussie, 22 puis 61 reçus | ajouter une répétition CI depuis le code API observé et vérifier les lectures de revendication et de gestion après retour | confirmer les deux scénarios Compose et conserver la preuve de sauvegarde réelle à part dans #17

2026-12-15 | Codex | codex/qmaps-linked-ownership-read-deadlines | deux blocages reproduits, 288 tests ciblés verts | borner les GET des liens de revendication et de gestion avec reprise sur la même fiche et le même compte | confirmer la recette Chromium puis la CI avant fusion

2026-12-15 | Codex | codex/qmaps-merchant-contact-deadlines | trois blocages reproduits, 286 tests ciblés verts | borner la lecture et la mise à jour des coordonnées, puis relire la fiche après un envoi incertain en gardant le brouillon | confirmer la recette Chromium et la CI avant fusion

2026-12-15 | Codex | codex/qmaps-photo-moderation-timeouts | trois blocages reproduits, 277 tests ciblés verts | borner les lectures et décisions de modération photo, avec reprise de la même page et relecture après une décision incertaine | confirmer la recette Chromium et les contrôles GitHub avant fusion

2026-12-15 | Codex | codex/qmaps-claim-submission-stalled-response | deux blocages reproduits, 183 tests ciblés verts | borner l’envoi de revendication et le suivi sans renvoyer automatiquement la demande | confirmer la recette Chromium, la CI et la publication Web autorisée

2026-12-15 | Codex | codex/qmaps-transfer-creation-ambiguous-conflict | défaut reproduit, 67 tests ciblés verts | conserver la référence de création d’un transfert après un conflit HTTP ambigu | confirmer la recette Chromium et la CI avant fusion

2026-12-15 | Codex | codex/qmaps-claim-history-timeout | blocages des deux pages reproduits, 218 tests Web ciblés verts | permettre au demandeur de relire la page de suivi exacte après une réponse suspendue, sans perdre les dossiers déjà affichés | confirmer la recette Chromium et les contrôles du candidat

2026-12-15 | Codex | codex/qmaps-owner-reviews-guest-aliases-20261212 → PR #442 | synchronisé sur fa5be356 | contrôler les refus JSON privés des deux GET anonymes des avis propriétaires avant la préparation SQL | confirmer la recette HTTP et les contrôles sur cette base

2026-12-15 | Codex | codex/qmaps-claim-console-timeouts | blocages POST et GET reproduits, 194 tests ciblés verts | borner les lectures et les décisions de revendication, puis relire le reçu exact sans rejouer la décision | vérifier la CI et le Web après livraison autorisée

2026-12-15 | Codex | codex/qmaps-admin-moderation-readonly-proof | 87 tests ciblés verts | vérifier en lecture seule la page de photos et le reçu privé avec une session admin existante | confirmer la recette PostgreSQL et la CI avant fusion

2026-12-15 | Codex | codex/qmaps-listing-moderation-receipt-navigation | défaut reproduit puis corrigé en Chromium et PostgreSQL 17.12 jetable, 217 tests Web verts | conserver le reçu exact du signalement pendant la navigation du même administrateur | confirmer la CI et vérifier la publication Web et API séparément

2026-12-15 | Codex | codex/qmaps-photo-moderation-release-check | absence de contrôle reproduite sur les quatre accès API | vérifier sans session la route paginée des photos signalées pendant le contrôle du SHA de gestion | exécuter après la livraison autorisée de l’API

2026-12-15 | Codex | codex/qmaps-photo-moderation-pagination | plafond reproduit puis corrigé sur PostgreSQL 17.12 jetable, 62 tests Web ciblés et compilation verts | parcourir les photos signalées depuis la console, avec reprise de la lecture et projection historique conservée | confirmer la CI et vérifier les deux domaines après livraison autorisée

2026-12-15 | Codex | codex/qmaps-ownership-console-release-check | échecs reproduits, 56 tests ciblés et actionlint verts | contrôler anonymement les routes de décision et de transfert lors d’une livraison API | vérifier la recette HTTP et la CI exacte

2026-12-15 | Codex | taktak/qmaps-classic-collections-20261210 → PR #349 | PR #349 | regrouper les reçus de collections après #470 | confirmer la CI et les lectures publiques

2026-12-15 | Codex | taktak/qmaps-classic-collections-20261210 → PR #349 | réconcilié sur bfcd32b, ACL et HTTP en recette verts, 147 tests ciblés verts | conserver les historiques et les deux recettes API | confirmer la CI exacte et obtenir l’accord de Matt avant fusion

2026-12-15 | Codex | taktak/qmaps-classic-collections-20261210 → PR #349 | recette locale verte, branche réservée au propriétaire | limiter les droits SQL après 050 et valider la recette HTTP PostgreSQL 17.12 | confirmer la CI exacte; fusion et livraison réservées à Matt

2026-12-15 | Codex | codex/qmaps-claim-decision-navigation | défaut reproduit puis corrigé avec 177 tests Web ciblés verts | préserver le reçu exact de décision de revendication pendant la navigation du même administrateur | confirmer la CI et vérifier les deux domaines après livraison autorisée

2026-12-15 | Codex | codex/qmaps-347-reverification → PR #434 | quatre échecs reproduits sur main, 73 tests ciblés, Chromium et PostgreSQL 17.12 verts | intégrer la reprise des avis marchands masqués et les brouillons de réponse avec le vérificateur existant | confirmer la CI exacte et vérifier le résultat après livraison autorisée

2026-12-15 | Codex | codex/qmaps-transfer-initiation-receipt | défaut reproduit puis corrigé dans Chromium et PostgreSQL 17.12 jetable, 58 tests Web ciblés verts | préserver le reçu exact de création pendant la navigation du même administrateur | confirmer la CI puis vérifier les deux domaines après livraison autorisée

2026-12-15 | Codex | codex/qmaps-storefront-hidden-receipt → PR #448 | défaut reproduit et corrigé sur PostgreSQL 17.12 avec 063 déjà présente, 9 tests Web verts | intégrer le masquage du bouton d’action hérité en conservant le reçu privé | vérifier les contrôles GitHub avant fusion puis les deux domaines après livraison

2026-12-15 | GPT-6 | codex/qmaps-waitlist-receipt-recovery → PR #449 | synchronisation à main 4fba4b48 après fusion #450; code serveur/UI et pagination conservés | revalider les trois workflows sur ce HEAD; vérifier le SHA LIVE après publication autorisée | aucune donnée de production touchée

2026-12-15 | GPT-6 | codex/qmaps-waitlist-receipt-recovery → PR #449 | intégration de main 6b07a7a0 et de la pagination 063; route GET de récupération + drapeau client + conflit 409 conservés | revalider la CI exacte et les tests à 60 migrations; ne pas promouvoir avant preuve de livraison API | aucune donnée de production touchée

2026-12-15 | GPT-6 | codex/qmaps-waitlist-receipt-recovery → PR #449 | branche synchronisée avec main 3db74f6b; correctif limité aux reçus de liste d’attente | confirmer les trois workflows sur le HEAD fusionné et préserver le reçu terminal | aucun POST automatique; API et Web à revérifier séparément

2026-12-15 | Codex | codex/qmaps-waitlist-receipt-recovery → PR #449 | historique restauré à partir de main | conserver les deux reçus de recette et les 1314 lignes de suivi | confirmer la CI sur ce nouveau SHA

2026-12-14 | ChatGPT | codex/qmaps-waitlist-receipt-recovery → PR #449 | P1 cross-tab recovery correction verified on code HEAD 5d187f0b: 3/3 workflows, 5/5 jobs SUCCESS; 2,952 tests / 266 files; Go 4/4 | terminal receipt now triggers scoped GET /waitlist/current; active receipt replaces old only after validation; null/error preserves old; retry and pre-clear recheck; late reads aborted on account/listing/unmount | this commit is WORKLOG-only; recheck exact-head CI, then keep Draft for owner review; no merge/deploy

2026-12-13 | Codex | codex/qmaps-waitlist-receipt-recovery | 43 tests Web ciblés, recettes HTTP jetables | retrouver la demande active après un reçu perdu ou un rechargement | vérifier la combinaison en CI avant toute publication

2026-12-15 | Codex | codex/qmaps-owner-reviews-backup-proof-20261213 → PR #450 | actionlint, 4 modes simulés et 133 tests ciblés verts après correction des assertions CI | limiter le workflow général aux contrôles anonymes et retirer la sonde de branche liée à l’ancien SHA Web | confirmer la CI et relire le SHA de production après livraison autorisée

2026-12-15 | Codex | codex/qmaps-transfer-queue-pagination → PR #457 | recette validée | paginer la file indépendante des transferts de propriété au-delà de 100 demandes | vérifier les contrôles GitHub avant fusion et le SHA de production après livraison autorisée

2026-12-15 | Codex | codex/qmaps-hidden-claim-receipt | défaut reproduit, 173 tests Web ciblés réussis | relire en GET le reçu exact si la fiche quitte l’annuaire pendant un envoi incertain | confirmer la CI et la livraison Web après recette

2026-12-15 | Codex | codex/qmaps-transfer-receipt-navigation | défauts reproduits, 243 tests ciblés et Chromium/PostgreSQL jetables verts | préserver le reçu exact de transfert lors de la navigation du même administrateur | confirmer la CI du brouillon et la publication autorisée

2026-12-15 | Codex | codex/qmaps-owner-reviews-backup-proof-20261213 → PR #450 | trois régressions reproduites puis 78 tests ciblés réussis | limiter le workflow de recette production aux sessions autorisées existantes | confirmer la CI et les lectures avec les sessions déjà autorisées

2026-12-15 | Codex | codex/qmaps-owner-reviews-backup-proof-20261213 → PR #450 | trois faux succès reproduits puis refusés sur PostgreSQL 17.12, archives intactes à 22 et 59 reçus vérifiées | comparer décisions, attributions et rôles lors de la restauration | confirmer la CI isolée et conserver le contrôle avant livraison

2026-12-15 | Codex | codex/qmaps-owner-reviews-backup-proof-20261213 → PR #450 | quatre faux succès reproduits et corrigés, 6/6 scénarios locaux | comparer la restauration au SHA-256 consigné lors du dump et le revérifier à la fin | confirmer la CI et obtenir les preuves de production sur la ressource vérifiée

2026-12-15 | Codex | codex/qmaps-owner-reviews-backup-proof-20261213 → PR #450 | deux faux succès reproduits puis refusés, 20 tests ciblés verts | exiger les deux domaines publics dans la carte des sessions marchandes | confirmer les contrôles GitHub et les lectures lorsque les sessions autorisées seront disponibles

2026-12-15 | Codex | codex/qmaps-owner-reviews-backup-proof-20261213 → PR #450 | défauts reproduits puis corrigés, 20 tests locaux réussis | exiger le SHA API avant et après la QA marchande et vérifier les identifiants Coolify | confirmer les contrôles GitHub sur le brouillon avant toute utilisation manuelle

2026-12-15 | Codex | codex/qmaps-owner-reviews-backup-proof-20261213 → #450 | PR #450, 10/10 tests locaux, LIVE bloqué 404 sur 4/4 | isoler les contrôles manuels, vérifier la santé et reprendre 55932cf5 | confirmer la CI, les protections des environnements et la restauration isolée

2026-12-15 | Codex | codex/qmaps-backup-guest-receipts → #450 | deux archives partielles reproduites puis refusées sur PostgreSQL 17.12 jetable | comparer les demandes des visiteurs et les préférences d’annuaire à la restauration | reprendre le commit avec #450 avant sa validation exacte

2026-12-14 | ChatGPT | codex/qmaps-owner-reviews-backup-proof-20261213 → PR #450 | blocked: NO-GO LIVE; owner-reviews 4/4 HTTP 404, Coolify metadata protected by authentication, Google Drive disabled by admin | Fleet supervisor 17:46 EST. Re-read GitHub project notes, PRs #450/#453, migration runbook and issue #17. Fresh LIVE #49413175576 on docs HEAD d9f59913: Web manifests 2/2 81c40de5d8fba94d473da1023dae3329a93d195d; API 4/4 8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396; health/directory/pages/assets tested PASS; owner-reviews HTTP 404 JSON 4/4 (401 expected). Coolify metadata #49413175619 and post-WORKLOG retest #49413571417: public /health HTTP 200; unauthenticated project/environment/application GETs HTTP 401; DNS/TLS pass; existing token false; merchant QA sessions false. Browser blocker exact: "Browser access requires the originating browser context. Open ChatGPT in the browser with the connected extension and try again." Drive status exact: DISABLED_BY_ADMIN / NOT_AVAILABLE / installed=false; no Drive tools, so no Drive read/write. New issue activity #7712338250 (15:07 EST): PR #349 collections UI fixes HEAD 43d856c; exact CI 3/3 workflows, 5/5 jobs SUCCESS; PR still open/unmerged/mergeable, owner-reserved Coolify redeploy + merge not done. PR #450 previous code HEAD a2b6f54: 3/3 workflows, 5/5 jobs SUCCESS; current docs HEAD d9f59913: merchant/guest #49413183406 SUCCESS (2/2), PostgreSQL/API #49413183411 SUCCESS (2/2), CI #49413183412 still IN_PROGRESS at last read. PR #453 HEAD 41f56369 OPEN/DRAFT, exact CI/API/merchant 3/3 workflows, 5/5 jobs SUCCESS. main=f1e50b93. DEPLOYMENT and WORKLOG updated; issue #17 note #7716618813 records the pass. No merge, redeploy, deploy, migration, production SQL, secret access/change, backup/restore, login/logout, purchase, email or external send | next: restore authorized originating Coolify browser context and Drive admin availability; separately verify production ledger and non-pruning backup/isolated restore before any approved change


2026-12-14 | ChatGPT | codex/qmaps-owner-reviews-backup-proof-20261213 → PR #450 | blocked: NO-GO LIVE; owner-reviews 4/4 HTTP 404; administrative metadata endpoints require authentication and no existing token/session is available | Read-only Coolify run #49352365395 on HEAD c5aee9eb: health endpoint HTTP 200; DNS A records resolve (one each) for coolify.takatak.ca, qmaps.ca, api.qmaps.ca; unauthenticated GETs to project, environment and application endpoints each return HTTP 401; no existing Coolify API token; merchant QA sessions unavailable. Latest public probe #49351809256 on HEAD 17d0ce08: API release SHA 8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396 on 4/4 origins, health/directory pass, owner-reviews 4/4 HTTP 404; Web manifests 2/2 at 81c40de5d8fba94d473da1023dae3329a93d195d and routes/assets pass. main=f1e50b93; main contains the route, live API source lacks it; 59 migration files on main vs22 at API source (37 source deltas; physical ledger not read). Browser list_tabs still cannot access originating context. Current HEAD c5aee9eb PR checks CI #49352387226 and merchant #49352387061 in progress, PostgreSQL/API #49352387059 queued; previous HEAD 17d0ce08 had merchant and PostgreSQL/API SUCCESS, CI remained in progress. Google Drive DISABLED_BY_ADMIN/NOT_AVAILABLE; no new Drive addendum. No production DB, backup/restore, migration, merge, deployment, login/logout, purchase, email or external send | next: restore authorized existing Coolify metadata access; separately read physical migration ledger, verify a non-pruning backup by isolated restore, then controlled API delivery and four-origin verification; re-enable Drive for the addendum

2026-12-14 | ChatGPT | codex/qmaps-owner-reviews-backup-proof-20261213 → PR #450 | blocked: NO-GO LIVE; owner-reviews fails 4/4 HTTP 404 and API SHA is stale; Coolify public health is now HTTP 200 but metadata access remains unavailable | Fresh exact-head public probe #49351480407 on HEAD 35c9b81b: release API 4/4 at 8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396; health and directory GETs pass; owner-reviews 4/4 HTTP 404; Web manifests 2/2 at 81c40de5d8fba94d473da1023dae3329a93d195d, checked routes/assets load. Coolify read-only #49351480340: DNS A records resolve (one each) for coolify.takatak.ca, qmaps.ca, api.qmaps.ca; /api/v1/health HTTP 200, DNS 0.0008 s, connect 0.062 s, TLS 0.130 s, first byte 0.458 s; existing API token false; existing merchant QA sessions false. Previous timeout #49296503966 was intermittent and is superseded by the newer HTTP 200 probe. Latest HEAD 35c9b81b CI #49351500680, PostgreSQL/API #49351500647 and merchant/guest #49351500588 are IN_PROGRESS at time of this entry; prior HEAD 51668c85 had 3/3 workflows, 5/5 jobs SUCCESS. main=f1e50b93. Google Drive currently DISABLED_BY_ADMIN/NOT_AVAILABLE; prior #453 update records both QMAPS documents updated/read back at 12:52 UTC, no fresh Drive addendum possible now. No production DB read, backup, restore, migration, merge, deploy, login/logout, purchase or external send | next: obtain read-only metadata access to the existing Coolify resource; verify physical migration ledger and non-pruning backup + isolated restore under separate authority; then controlled API release, re-run four-origin gates, re-enable Drive for notes

2026-12-14 | ChatGPT | codex/qmaps-owner-reviews-backup-proof-20261213 → PR #450 | blocked: NO-GO LIVE; API release remains behind main, owner-reviews 4/4 HTTP 404; Coolify request times out despite DNS/TLS; required operator and merchant QA credentials unavailable | Exact HEAD 51668c853a14df8e2c6045169e3a604e8f2a383c: CI #49296512644 SUCCESS; PostgreSQL/API #49296512834 SUCCESS (2/2 jobs); merchant/guest #49296512910 SUCCESS (2/2 jobs). Coolify read-only run #49296503966: DNS and A record resolve for coolify.takatak.ca, qmaps.ca, api.qmaps.ca; TLS connect 0.101 s; health curl exit 28 after 15 s, HTTP 000; no existing Coolify API token; merchant QA sessions absent (run #49295021647). Latest public probe #49292832588 at 2026-12-14 13:13:45Z: API release SHA 8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396 on 4/4 origins; health/directory endpoints pass; owner-reviews 4/4 HTTP 404; Web manifest 2/2 at 81c40de5d8fba94d473da1023dae3329a93d195d and required routes/assets load. main=f1e50b93. Google Drive integration currently DISABLED_BY_ADMIN/NOT_AVAILABLE; prior PR #453 note says the Phase 2 report and November launch journal were updated/read back at 12:52 UTC, but this pass cannot access Drive. No production DB/backup/restore/migration/merge/deployment/login/logout/external send/purchase | next: regain read-only Coolify metadata access; separately prove the physical migration ledger and non-pruning backup plus isolated restore; then authorize controlled API delivery and re-run four-origin live gates; re-enable Drive to append this exact checkpoint

2026-12-14 | ChatGPT | codex/qmaps-owner-reviews-backup-proof-20261213 → PR #450 | NO-GO LIVE; diagnostics prove stale API and unavailable operator/authenticated QA; no production action | combined external GET run 49292832588 HEAD fa5c861: Web release qmaps.ca+www 2/2 exactly 81c40de5 and same bundles/assets; API manifests stable 4/4 at 8e6ffa9052; health 4/4; directory pages 6/6; owner-reviews 404 application/json 4/4. Coolify public health run 49293736041: curl 28 timeout, HTTP000; existing Coolify token unavailable. Merchant existing-session GET-only run 49295021647: SUCCESS workflow, exact safe output existing_merchant_qa_sessions_available=false; no GET, login or logout executed. Latest PR450 head 9386d1e3; CI/API/merchant 49295853873/49295853808/49295854018 queued; Coolify+existing sessions run 49295843665 pending. Drive disabled admin. | next: collect runner results; otherwise hard blocker = no Coolify session/token, no QA sessions; read-only DB ledger and rollback unavailable; no merge PR349/deploy until auto-deploy status and physical ledger/backup restore are known

2026-12-14 | ChatGPT | codex/qmaps-owner-reviews-backup-proof-20261213 → PR #450 | owner-reviews workflow scope + read-only Coolify checklist verified on code HEAD d0c134fa: 3/3 workflows, 5/5 jobs SUCCESS; 2,941 tests / 266 files; Go 4/4 | owner-reviews dispatch maps to anonymous --owner-reviews UUID (4 origins, exact 401 JSON/private,no-store); metadata-only qmaps-api-postgresql checklist records exact resource IDs and gates DB/backup/migration separately | this commit is WORKLOG-only; recheck exact-head CI, no dispatch/DB/backup/migration/deployment

2026-12-14 | ChatGPT | codex/qmaps-finalisation-checkpoint-20261213 → PR #453 | NO-GO, 0/8 LIVE; fresh external Web/API proof; Coolify and authenticated owner QA unavailable | run 49292832588: Web qmaps.ca+www manifests exactly 81c40de5 2/2 before/after, bundles same, public pages and assets PASS; API releases stable 8e6ffa9052 4/4, health 4/4, directory-pages 6/6, anonymous owner-reviews 404 JSON 4/4. Coolify public health runner 49293736041 timed out curl 28 / HTTP000; no existing Coolify bearer token. Existing merchant cookie-only QA run 49295021647: no existing merchant session secrets, script skipped before any HTTP request (no login/logout). New PR450 head 9386d1e3 and PR453 head 4f62aec1: checks queued (49295853873/53808/54018 and 49295852407/52409/52436). Production API 275 commits behind main; actual migration ledger unknown; Drive DISABLED_BY_ADMIN; no production changes | next: collect pending diagnostic CI; restore read-only Coolify origin or pre-existing read token and QA sessions; verify migration ledger, then separately approved archive/isolated restore and API/Web rollout

2026-12-14 | ChatGPT | codex/qmaps-finalisation-checkpoint-20261213 → PR #453 | blocked: NO-GO 0/8 LIVE; original authenticated Coolify browser context unavailable | Fresh GitHub readback: main f1e50b93; #449 c9458714, #450 2c7ff175, #453 2ba2e58, #454 2c495843 exact-head CI 3/3 workflows (5/5 jobs); #446/#451/#452 4/4 workflows; #448/#349 3/3; #453 diff WORKLOG.md only (+10/0), 12 ahead/0 behind; SSH deploy run 49060684657 SKIPPED; branch metadata protected=false, rulesets=[]; branch-protection detail endpoint 403 Resource not accessible by integration. No new public GET per existing hold; last recorded Web 81c40de5 (3/3), API 8e6ffa90 (4/4), health 4/4, owner-reviews 4/4 HTTP 404. No production DB/backup/restore/migration/deploy/merge | next: operator restores originating authenticated Coolify context for metadata-only qmaps-api-postgresql inspection; separate approvals for DB read, non-pruning backup/isolated restore, migration/publish; owner arbitration of overlapping PRs

2026-12-14 | ChatGPT | codex/qmaps-finalisation-checkpoint-20261213 → PR #453 | blocked: NO-GO, 0/8 jalons LIVE; API/Web non-convergence and 4/4 owner-reviews HTTP 404 | Re-read AGENTS.md, WORKLOG, issue #17, 14 open PRs and current QMAPS Drive journal + Phase 2 report; main f1e50b93; TTL=0 public GET: Web 3/3 81c40de5 (main +1), API 4/4 8e6ffa90 (main +275), health 4/4 PostgreSQL, homepages 3/3, owner-reviews 4/4 HTTP 404; compare #450→API +291 and #454→Web +10; server/index.mjs at API SHA lacks ownerReviewsRoute while main contains it; #453 c40f1861, #450 2c7ff175, #449 c9458714, #454 2c495843 exact CI 3/3 workflows/5/5 jobs; #349 f4ea14d exact CI 3/3 but owner approval explicitly required; #451/#452 overlap; #412 mergeable=false/stale base; deploy run 49060684657 SKIPPED; no production DB/backup/restore/migration/deploy/merge | next: operator metadata-only inspection of qmaps-api-postgresql in original authenticated Coolify context; separate approvals for DB read-only, non-pruning backup + isolated restore, migration/API-Web release; reconcile open PRs; reverify exact live SHAs/routes after authorized release

2026-12-14 | ChatGPT | codex/qmaps-finalisation-checkpoint-20261213 → PR #453 | blocked: NO-GO; Web/API non-convergence and owner-reviews 4/4 HTTP 404; Coolify originating browser context unavailable | Fresh remote ttl=0 GETs: Web 3/3 SHA 81c40de5 (main +1), API 4/4 SHA 8e6ffa90 (main +275), health 4/4 PostgreSQL, homepages 3/3, owner-reviews 4/4 404; #449 c9458714, #450 2c7ff175, #454 2c495843 each 3/3 workflows/5/5 jobs SUCCESS; prior #453 HEAD b4023a960 3/3 workflows/5/5 jobs SUCCESS; WORKLOG history restored to 1,323 lines, PR diff +8/-0; issue #9 closed not_planned, not a PR; local curl 6 also affected github.com/example.com but TinyFish remote fetch succeeded; no production DB/backup/restore/migration/deploy/merge | next: operator restores original authenticated Coolify browser context; metadata-only resource inspection; separate approvals for DB read-only, non-pruning backup + isolated restore, then migration/API-Web release and fresh four-origin verification

2026-12-14 | ChatGPT | codex/qmaps-finalisation-checkpoint-20261213 → PR #453 | fleet pass: #449 P1 fixed, HEAD c9458714 exact CI 3/3 workflows 5/5 jobs, 2,952 tests/GO4; #450 owner-reviews workflow + metadata-only operator checklist, HEAD 2c7ff175 exact CI 3/3 workflows 5/5 jobs, 2,941 tests/GO4; #453 5b6789d5 and #454 2c495843 each 3/3 workflows/5/5 jobs | LIVE Web 3/3 SHA 81c40de5; API 4/4 SHA 8e6ffa90; health 4/4 QMAPS/PostgreSQL; owner-reviews 4/4 HTTP 404; Web→main +1, API→main +275; competitor check GBP/Yelp/Apple/YP; no prod DB/backup/migration/deploy | next: metadata-only qmaps-api-postgresql inspection via existing authorized Coolify context; separate approvals for DB read-only, backup/restore and migration/publish; keep PRs Draft; recheck live after authorized release

2026-12-13 | ChatGPT | codex/qmaps-finalisation-checkpoint-20261213 → PR #453 | blocked: Coolify browser access requires the originating browser context | Re-read AGENTS.md, WORKLOG.md head, issue #17, Phase 2 report, QMAPS launch journal and evidence spreadsheet; main f1e50b93; PR #434 open/draft on current main at a38d80d5 with 3/3 workflows SUCCESS; Browser list_tabs again refused the originating context; no Coolify identity, volume, image or migration ledger observed; Google Business Profile/Yelp competitor comparison documented, with FR/EN provenance, deduplication, verified reviews, privacy lifecycle and per-component observability as differentiators; no code or production changes | next: Matt/operator opens the original connected browser context with the authorized existing Coolify qmaps-api-postgresql session; perform identity and migration-ledger checks read-only, then seek separate approval for non-pruning backup/isolated restore before any migration or deployment

2026-12-13 | ChatGPT | codex/qmaps-finalisation-checkpoint-20261213 → PR #453 | blocked: NO-GO; current public LIVE probes could not resolve DNS from this execution environment; no production mutation | Re-read QMAPS source notes; verified main checkpoint f1e50b93, open duplicate privacy PRs #451/#452 with 4/4 CI success each; Coolify operator access, production backup/restore, migration ledger, API/web convergence, authenticated QA, Supabase exit, Stripe Sandbox, privacy/store approval and signed mobile distribution remain unproven; Yelp + Google Business Profile competitor analysis recorded | obtain owner-authorized Coolify access, perform non-pruning backup and isolated restore before any migration/deploy; owner to arbitrate #451/#452; repeat public GET verification from an authorized network

2026-12-15 | GPT-6 | diagnostic QMAPS #349 | manifeste Web observé mis à jour à main 24545d16; suite à la sonde 10:09Z qui a vu 24545d16 sur apex+www | vérifier HTML, entrée, modules et stabilité du manifeste avant/après | API collections 404 restent NO-GO; aucun déploiement/SQL

2026-12-15 | GPT-6 | taktak/qmaps-classic-collections-20261210 → PR #349 | diagnostic GET-only mis à jour pour comparer les assets publics au SHA Web observé 4fba4b48 après changement de release; aucun code métier touché | confirmer pages, bundles et modules apex/www; API collections 404 reste bloquant | pas de déploiement ni de migration production

2026-12-14 | Claude (opérateur Taktak) | taktak/qmaps-classic-collections-20261210 → PR #349 | audit frontend + correctifs a11y/FR | Collections.tsx + CollectionContents.tsx : input nom de collection et Switch « publique » sans nom accessible → aria-label ajoutés ; texte FR fautif « utilisez leur connexion » → « connectez-vous » ; lien de connexion favoris non stylé → text-primary underline ; « Chargement… » → role=status ; boutons bruts (CRÉER, carte Créer, Réessayer) → type=button | états d'erreur 401/404/503 vérifiés OK (404→introuvable, isError→alerte+Réessayer, mutation role=alert/status) | tsc+build+17 tests collections verts

2026-12-14 | Claude (opérateur Taktak) | taktak/qmaps-classic-collections-20261210 → PR #349 | revue code + correctif | revue lecture collections (auth/migrations/routes/tests) : OK, 1 défaut réel corrigé — POST /v1/me/collections/:id/items avec businessId inexistant (clé étrangère 23503) renvoyait 500, désormais 404 « Commerce introuvable » (même motif que 23505→409) ; assertion ajoutée au pilote live | re-prouvé pile jetable (pilote owned-collections vert incl. garde commerce inconnu), tsc/build/collection tests verts | BLOCAGE inchangé = 2 gestes propriétaire

2026-12-13 | Claude (opérateur Taktak) | taktak/qmaps-classic-collections-20261210 → PR #349 | rebasé sur main f1e50b9, vert | collections API indépendante, migration 050 (toujours libre sur main) ; passe de finalisation profonde + 2e vérification indépendante | BLOCAGE PERSISTANT = geste propriétaire : Redeploy API Coolify (qmaps-api-postgresql) + Merge #349, refusés au garde-fou d'exécution | API LIVE reste 8e6ffa9 (404 prod sur /collections,/attributes) ; web live 81c40de

2026-12-12 | ChatGPT | taktak/qmaps-classic-collections-20261210 → PR #349 | PR · 9 tests ciblés réussis (Bun) | conserver les deux historiques et vérifier les collections sur #439 | confirmer la CI et la disponibilité de l’API avant le Web

2026-12-14 | ChatGPT / TAKATAK | codex/qmaps-ios-archive-metadata-20261212 → PR #446 | PR #446 brouillon, CI exacte à confirmer | appliquer le contrôle de métadonnées à la xcarchive signée avant export, test synthétique sans signature | confirmer les tests natifs et conserver le hold production/signature

2026-12-13 | Codex | codex/qmaps-ios-archive-metadata-20261212 | 5 divergences reproduites puis bloquées, 9 tests réussis | comparer les métadonnées de l’archive iOS et de l’application au projet Release | confirmer la CI native et relire le reçu sans signature de distribution

2026-12-13 | Codex | codex/qmaps-history-receipt | trois défauts reproduits, 12 tests ciblés verts | confirmer le reçu exact de l’histoire sans renvoyer une écriture incertaine | confirmer la CI et le module Web servi

2026-12-13 | ChatGPT | codex/qmaps-347-reverification → PR #434 | active | réconcilier WORKLOG.md avec main f1e50b93, vérifier les contrôles CI de la tête actuelle, inventorier les gates zéro-Supabase/natif et actualiser Yelp | terminer les vérifications et consigner fait/reste dans GitHub #17 + Drive; aucun merge ni déploiement

2026-12-12 | Taktak | codex/qmaps-347-reverification → PR #434 | PR #434 | préserver les brouillons entre pages, corriger le message de page vide et les avertissements React après la nº 444 | vérifier la CI et attendre la preuve de livraison de l’API au ticket nº 17

2026-12-13 | Codex | codex/qmaps-public-qa-and-post-revisions | écrasement reproduit puis bloqué sur PostgreSQL 17.12 jetable, éditeur couvert | préserver le texte inchangé d’une publication propriétaire | confirmer la CI et le reçu publié après livraison API autorisée

2026-12-13 | Codex | codex/qmaps-public-qa-and-post-revisions | 72 tests ciblés et trois rôles relus sur PostgreSQL jetable | relire les sessions déjà autorisées sur qmaps.ca et www.qmaps.ca | confirmer la CI et les lectures quand des sessions sont autorisées en production

2026-12-12 | Taktak | codex/qmaps-347-reverification → PR #434 | PR #434 | conserver les deux historiques et les contrôles des avis sur main 8f408b14 après les nº 441 et 443 | confirmer la CI du brouillon puis attendre la preuve de livraison API du ticket nº 17

2026-12-13 | Codex | codex/qmaps-full-profile-revisions | régression reproduite et corrigée sur PostgreSQL 17.12 jetable | préserver le nom hérité quand une révision complète accompagne une modification de description | confirmer la CI du candidat et le SHA API après livraison autorisée

2026-12-13 | Codex | codex/qmaps-existing-qa-sessions | 70 tests ciblés verts sur sessions synthétiques | vérifier les lectures QA avec des sessions existantes sans déconnexion | confirmer la CI, les versions servies et les lectures lorsque des sessions autorisées sont disponibles

2026-12-13 | Codex | codex/qmaps-existing-qa-sessions | perte du repère reproduite puis corrigée sur PostgreSQL jetable | préserver le repère d’une fiche après correction d’espaces insécables dans la rue, la ville, la province ou le code postal | confirmer la CI et le SHA de l’API après livraison autorisée

2026-12-12 | ChatGPT | codex/qmaps-347-reverification → PR #434 | PR #434 · 69 tests ciblés réussis (Bun) | conserver les avis voisins et les deux historiques après #439 | prouver la CI et le refus invité de la route des avis

2026-12-13 | Codex | codex/qmaps-receipt-and-journeys | écrasement reproduit puis bloqué sur PostgreSQL jetable | exiger une révision structurée exacte des commodités tout en acceptant les anciens clients | confirmer la CI puis le SHA et la lecture sur les deux domaines après livraison autorisée

2026-12-13 | Codex | codex/qmaps-receipt-and-journeys | réactivation reproduite, 20 tests ciblés verts | retirer les interrupteurs sans effet des notifications par courriel Classic et ouvrir le soutien depuis les paramètres | confirmer la CI et le module Web servi

2026-12-13 | Codex | codex/qmaps-readback-and-management | deux défauts SDK reproduits, 37 tests ciblés verts | retrouver les avis anciens de la file de sécurité Classic, préciser la portée de la recherche et relire la même page après une décision | confirmer le module Web servi et la CI exacte

2026-12-13 | Codex | codex/qmaps-readback-and-management | 404 reproduit puis corrigé sur PostgreSQL jetable, compatibilité antérieure vérifiée | maintenir la lecture des reçus de modération sans droit d’écriture et suspendre les nouvelles décisions sans lecteur | confirmer la CI et le SHA de l’API après livraison autorisée

2026-12-13 | Codex | codex/qmaps-account-journey-continuity | défaut reproduit sur deux fiches et vérifié avec le SDK en recette | transmettre la fiche des statistiques aux coordonnées, à la galerie et aux services, puis au menu depuis les coordonnées | confirmer le module Web et les trois navigations au SHA assemblé

2026-12-13 | Codex | codex/qmaps-account-journey-continuity | écriture erronée reproduite puis bloquée sur PostgreSQL jetable | préserver le nom, la description et leur version exacte dans le profil propriétaire | confirmer la CI et vérifier le SHA de l’API après livraison autorisée

2026-12-12 | Codex | codex/qmaps-continuity-and-verification | 404 reproduit puis quatre lectures rétablies sur PostgreSQL jetable | garder les reçus privés et la raison du retrait sans annoncer une action indisponible | confirmer la CI et le SHA après livraison autorisée

2026-12-12 | Codex | codex/qmaps-continuity-and-verification | limite et filtre manquant reproduits, 77 tests ciblés verts | retrouver les campagnes anciennes dans le filtre administrateur et relire la même page après une décision incertaine | confirmer la CI et le module Web servi

2026-12-12 | Codex | codex/qmaps-readable-claims-and-activity | régression reproduite et corrigée sur PostgreSQL jetable | garder les reçus de revendication lisibles lorsque leur motif facultatif est indisponible | confirmer la CI et le SHA de l’API après livraison autorisée

2026-12-12 | Codex | codex/qmaps-readable-claims-and-activity | course et faux état vide reproduits, 12 tests ciblés verts | isoler le fil Activité par compte et permettre de relire les abonnements indisponibles en GET | confirmer la CI et le module Web servi

2026-12-12 | Taktak | codex/qmaps-347-reverification | done | deux blocages reproduits puis corrigés après retrait d’un avis, 2 921 tests Web et Chromium verts | confirmer la CI PostgreSQL puis le refus invité de la route owner-reviews après livraison API autorisée


2026-12-12 | Codex | codex/qmaps-verified-claims-and-journeys | faux indicateurs reproduits et corrigés sur PostgreSQL jetable | annoncer séparément la correction et le retrait des actualités selon leurs droits de lecture et d’écriture | confirmer la CI et le SHA de l’API après livraison autorisée

2026-12-12 | Codex | codex/qmaps-verified-claims-and-journeys | limite reproduite dans les deux galeries, 28 tests Web ciblés verts | atteindre les anciennes photos Classic avec un curseur stable et conserver les photos déjà chargées | confirmer le module de modération servi et la CI exacte

2026-12-12 | Claude (opérateur Taktak) | taktak/qmaps-classic-collections-20261210 → PR #349 | rebasé sur main bf5f327, vert, prêt à fusionner | collections (listes nommées) sur l'API indépendante, migration 050-collections-grants (050 toujours libre sur main) ; remis à jour après +37 commits (harness: pris les pilotes attributes/history enrichis de main + ajout verifyOwnedCollections) | BLOCAGE PERSISTANT = geste propriétaire : déploiement API Coolify (bouton Redeploy sur qmaps-api-postgresql) + clic Merge sur #349, les deux refusés au garde-fou d'exécution de l'agent (auto-mode) | API LIVE reste 8e6ffa9 (404 en prod sur /v1/collections, /v1/places/:id/attributes, /hours) ; web live bf5f327

2026-12-11 | Claude | taktak/qmaps-classic-collections-20261210 → PR #349 | prouvé & remis à jour sur main #394 | collections (listes nommées) sur l'API indépendante (migration 050-collections-grants, identique au rebase ChatGPT; routes /v1/collections, /v1/me/collections[/:id][/items], /v1/me/collection-names; useCollections+CollectionContents via ownedApi) — PR rebasée sur main courant, conflit WORKLOG résolu | re-prouvé: migration 050 appliquée pile jetable (ledger), pilote live owned-collections vert, 2673 tests web, typecheck+build OK, launch 16/16 | API LIVE reste 8e6ffa9 → inerte jusqu'au déploiement API opérateur (Coolify)
2026-12-10 | ChatGPT | taktak/qmaps-classic-collections-20261210 → PR #349 | reprise sur main, migration 050 | reprendre le port des collections nommées vers l’API indépendante sans écraser 037–049; routes propriétaire/publiques, RLS existante et reçus idempotents conservés | CI complète sur le nouveau head puis fusion seulement si verte; aucun SQL/LIVE avant registre + sauvegarde

2026-12-12 | Codex | codex/qmaps-classic-review-receipt-432 | boucle et faux reçu reproduits, 57 tests Web ciblés verts | ouvrir l’onglet Avis et confirmer l’avis de la fiche Classic sans rejouer l’envoi | confirmer PostgreSQL jetable, la CI et le module Web servi

2026-12-12 | Codex | codex/qmaps-private-read-receipts | disponibilité erronée reproduite et corrigée sur PostgreSQL jetable | vérifier les droits avant d’annoncer la gestion des avis et confirmer la réponse par relecture exacte | confirmer la CI et le SHA de l’API après livraison autorisée

2026-12-12 | Codex | codex/qmaps-private-read-receipts | trois faux reçus reproduits, 67 tests et PostgreSQL jetable verts | exiger la projection exacte des préférences #35 et l’absence de ville et de catégories après retrait | confirmer la CI et les vérifications en ligne

2026-12-12 | Codex | codex/qmaps-merchant-review-compatibility | PUT inattendu reproduit, 70 tests ciblés verts | garder les avis marchands en lecture seule sans capacité propriétaire confirmée et préserver la réponse dans Mon espace | confirmer la CI, le SHA Web et la relecture de la capacité API

2026-12-12 | Codex | codex/qmaps-owner-integrity-430 | 17 faux états de disponibilité reproduits puis corrigés sur PostgreSQL jetable | exiger les droits de lecture des colonnes pour les sections de gestion de fiche | confirmer la CI et le SHA de l’API après livraison autorisée

2026-12-12 | Codex | codex/qmaps-classic-confirmed-details-430 | faux succès reproduit, 27 tests SDK isolés verts | confirmer la photo Classic avec un reçu exact ou une relecture de la même ligne sans rejouer l’envoi | vérifier la CI et le module Web servi

2026-12-12 | Codex | codex/qmaps-readonly-review-fallback | faux échec reproduit, 64 tests ciblés et PostgreSQL jetable verts | valider la présence d’un élément NULL dans la lecture seule d’un attribut propriétaire hérité | confirmer la CI et le Web servi

2026-12-12 | Taktak | codex/qmaps-merchant-reviews-independent → PR #347 | PR #347 | réconcilier le raccordement des avis avec main sans retirer les garde-fous existants | CI combinée, publication par la voie existante et preuves LIVE distinctes

2026-12-12 | Codex | codex/qmaps-classic-account-receipt | écrasement reproduit puis corrigé, PostgreSQL jetable et 74 tests Web ciblés verts | ouvrir depuis l’aperçu Classic la galerie de la fiche exacte et préserver les photos ajoutées ailleurs | vérifier la CI et le module Web servi

2026-12-12 | Codex | codex/qmaps-owner-integrity-429 | faux reçu reproduit puis refus vérifié sur PostgreSQL jetable | préserver les coordonnées privées et publiques lorsque le texte ou la révision de contact est mal formé | confirmer la CI puis le SHA de l’API livrée

2026-12-12 | Codex | codex/qmaps-confirmed-evidence | faux reçu reproduit, 62 tests ciblés verts | confirmer les entrées et modules des parcours client, commerçant et administrateur malgré les caches de route | vérifier la CI et la preuve sur les deux domaines

2026-12-12 | Codex | codex/qmaps-classic-project-reports | limite reproduite, 29 tests ciblés et PostgreSQL jetable verts | atteindre la 101e fiche du catalogue Classic à date égale et relire le même curseur sans toucher aux revendications | confirmer la CI et le module Web servi

2026-12-12 | Codex | codex/qmaps-owner-fields-428 | blocage reproduit et corrigé sur PostgreSQL jetable, 18 tests Web ciblés verts | garder les éléments NULL hérités des attributs dans la version et le reçu propriétaire | vérifier la CI, le Web servi et le SHA de l’API livrée par la voie autorisée

2026-12-12 | Codex | codex/qmaps-confirmed-account | faux formulaire reproduit, 52 tests ciblés et Chromium sur PostgreSQL jetable verts | vérifier le compte courant après un 401 d’une ancienne session de l’historique #35 | confirmer la CI et le Web servi

2026-12-12 | Codex | codex/qmaps-owner-receipts-427 | fermeture involontaire reproduite puis refusée sur PostgreSQL jetable | préserver les horaires hebdomadaires et le résumé public quand le type d’une plage ou du statut de fermeture est invalide | confirmer la CI et le SHA de l’API livrée par la voie autorisée

2026-12-12 | Codex | codex/qmaps-classic-appointments | omission reproduite avec le SDK Classic, 14 tests ciblés verts | garder les demandes en cours après une annulation entre deux pages et relire la même page après une transition incertaine | confirmer la CI et le module Web servi

2026-12-12 | Codex | codex/qmaps-private-results | historique vide erroné reproduit, 50 tests ciblés verts | vérifier le compte après la lecture de l’historique #35 même si toutes les fiches sont retirées | confirmer la recette Chromium, PostgreSQL et le Web servi

2026-12-12 | Codex | codex/qmaps-owner-contact-receipt | faux reçu reproduit et refus confirmé sur PostgreSQL jetable | préserver la saisie Unicode exacte des revendications en refusant les octets et les champs mal formés | vérifier la CI et le SHA de l’API livrée par la voie autorisée

2026-12-12 | Codex | codex/qmaps-classic-transfer-pages | limite reproduite avec le SDK Classic et 30 tests ciblés verts | retrouver la 101e demande de transfert à date égale et relire la même page après échec ou décision | vérifier la CI et le module Web servi

2026-12-12 | Codex | codex/qmaps-verified-receipts | omission reproduite, 162 tests ciblés et PostgreSQL jetable verts | enregistrer la consultation #35 ouverte par un lien direct dont l’UUID contient des majuscules | confirmer la CI et le Web servi

2026-12-12 | Codex | codex/qmaps-consultation-order | republication reproduite, 28 tests ciblés et PostgreSQL jetable verts | confirmer la version du contenu Classic lors de la modification et conserver le brouillon si elle a changé | confirmer la CI et les lectures commerçantes autorisées

2026-12-12 | Codex | codex/qmaps-consultation-order | perte du repère reproduite, PostgreSQL jetable et 13 tests ciblés verts | conserver le repère lors d’une correction d’espaces dans la ville ou la province héritée | vérifier la CI et le SHA de l’API livrée par la voie autorisée

2026-12-12 | Codex | codex/qmaps-consultation-order | ordre erroné reproduit et corrigé sur PostgreSQL jetable | préserver la date la plus récente si une consultation plus ancienne se termine après | confirmer l’ordre, le retrait et l’isolation après reconnexion en CI

2026-12-12 | Codex | codex/qmaps-native-receipts | écrasement reproduit avec le SDK et 18 tests ciblés verts | enregistrer et contrôler seulement les champs modifiés du logo et des points forts | vérifier la CI et les lectures autorisées du module Classic

2026-12-12 | Codex | codex/qmaps-native-receipts | écrasement reproduit, 30 tests ciblés et PostgreSQL jetable verts | conserver la révision brute des commodités et le brouillon lors d’une relecture | vérifier la CI et le module Web servi

2026-12-12 | Codex | codex/qmaps-native-receipts | artefacts et étapes GitHub vérifiés | consigner le run natif #66, son archive iOS non signée et l’échec de signature Android | confirmer les paquets signés via le coffre autorisé

2026-12-12 | Codex | codex/qmaps-approved-claim-qa | écrasement de la révision reproduit et 23 tests ciblés verts | conserver la révision brute des heures pendant une relecture du brouillon | vérifier la CI et le module Web servi

2026-12-12 | Codex | codex/qmaps-approved-claim-qa | omission reproduite avec le SDK et 26 tests ciblés verts | retrouver et traiter les avis Classic après les 150 premiers avec une pagination date et UUID | confirmer la CI, le module Web servi et la lecture administrateur autorisée

2026-12-12 | Codex | codex/qmaps-approved-claim-qa | trois faux succès reproduits, 106 tests ciblés verts et PostgreSQL jetable vérifié | confirmer le reçu exact de revendication et le refus d’un autre contexte pour le nouveau propriétaire | vérifier la CI en lecture seule et les révocations sur les trois alias

2026-12-12 | Codex | codex/qmaps-admin-read-context | doublon et perte du repère reproduits puis corrigés | remplacer le complément d’adresse reconnu dans Mon commerce en conservant le repère et la révision brute | confirmer la CI, le module Web servi et la lecture marchande autorisée

2026-12-12 | Codex | codex/qmaps-admin-read-context | omission reproduite en PostgreSQL et 37 tests ciblés verts | retrouver toutes les catégories Classic avec un curseur UUID quand l’ordre d’affichage change | vérifier la CI, le module Web servi et la lecture administrateur autorisée

2026-12-12 | Codex | codex/qmaps-admin-read-context | quatre faux succès reproduits et 103 tests ciblés verts | exiger le refus du contexte différent pour la console, la file et le reçu administrateur | confirmer la CI en lecture seule et les révocations sur les trois alias

2026-12-12 | Codex | codex/qmaps-owner-release-readiness | deux défauts reproduits avec le SDK Classic et 63 tests ciblés verts | préserver les prix et la visibilité modifiés ailleurs et reprendre le brouillon sur la révision relue | confirmer la CI, le module Web servi et la lecture marchande autorisée

2026-12-12 | Codex | codex/qmaps-owner-release-readiness | sept faux états de disponibilité reproduits et corrigés sur PostgreSQL jetable | exiger les droits d’exécution des sept sections de gestion de fiche dans le contrôle de livraison | confirmer la CI puis le SHA de l’API livrée par la voie autorisée

2026-12-12 | Codex | codex/qmaps-qa-client-context | PostgreSQL jetable vérifié | annoncer les réglages d’attente pour les fiches actives et garder la file privée accessible pour les autres | vérifier la CI et le SHA de l’API livrée par la voie autorisée

2026-12-12 | Codex | codex/qmaps-qa-client-context | faux succès reproduit et 110 tests ciblés verts | confirmer le refus du contexte différent sur les favoris et préférences de chaque compte de recette | vérifier le parcours client en CI sur l’API isolée

2026-12-12 | Codex | codex/qmaps-qa-client-context | écrasement concurrent reproduit avec le SDK et 108 tests ciblés verts | enregistrer les photos depuis la dernière révision et proposer la relecture de la même fiche | vérifier le module Web servi et la lecture marchande autorisée

2026-12-12 | Codex | codex/qmaps-restore-column-proof | requête 413 reproduite puis corrigée dans PostgreSQL jetable | accepter le corps de révision borné pour garder le site hérité intact lors d’une correction de téléphone | vérifier le SHA et la livraison API autorisée

2026-12-12 | Codex | codex/qmaps-restore-column-proof | faux reçu reproduit sur PostgreSQL jetable | vérifier les droits de lecture même limités à une colonne sur les comptes de la copie restaurée | vérifier le scénario de sauvegarde et restauration en CI

2026-12-12 | Codex | codex/qmaps-restore-column-proof | échec reproduit avec le SDK Classic et 98 tests ciblés verts | confirmer l’effacement d’une note facultative après relecture du reçu de modération | vérifier le module Web servi puis la lecture administrateur autorisée

2026-12-12 | Codex | codex/qmaps-restore-column-proof | retour Checkout en nouveau document reproduit puis validé dans Chromium local | retrouver le forfait confirmé pour le compte et la fiche dans le même onglet | vérifier le module Web servi et reprendre la recette Stripe Sandbox autorisée

2026-12-12 | Codex | codex/qmaps-audit-ci-dedup | appel redondant identifié dans les logs CI | garder une seule exécution des tests d’audit du registre par job PostgreSQL | confirmer le job exact et le SHA Web associé

2026-12-12 | Codex | codex/qmaps-migration-audit-chronology | PostgreSQL jetable et rollback vérifiés | garder le repère lorsque le propriétaire corrige un complément d’unité reconnu | vérifier la CI de la migration 058 et la livraison autorisée de l’API

2026-12-12 | Codex | codex/qmaps-migration-audit-chronology | chronologie erronée reproduite avec PostgreSQL et 13 tests verts | calculer les dates de première et dernière application dans la base | vérifier l’audit dans la CI du candidat

2026-12-12 | Codex | codex/qmaps-migration-audit-chronology | doublon reproduit avec le SDK et 84 tests ciblés verts | confirmer une réponse à un devis par référence exacte et relire un envoi ambigu en GET | vérifier le module Web servi puis reprendre la lecture connectée autorisée

2026-12-12 | Codex | codex/qmaps-migration-audit-chronology | retour vers une autre fiche reproduit et corrigé dans Chromium local | confirmer la fiche du retour Checkout Classic dans les commerces du compte et proposer la facturation ordinaire si elle est absente | vérifier le module Web servi puis la recette Stripe Sandbox autorisée

2026-12-12 | Codex | codex/qmaps-web-origin-consistency | PostgreSQL jetable et rollback vérifiés | réparer le résumé public d’une semaine inchangée et confirmer la paire dans le reçu propriétaire | vérifier la CI de la migration 056 et la livraison autorisée de l’API

2026-12-12 | Codex | codex/qmaps-web-origin-consistency | trois faux reçus reproduits et 107 tests ciblés verts | comparer les chemins et octets de l’entrée Web et du module de compte sur les deux domaines | vérifier le SHA et les fichiers en ligne

2026-12-12 | Codex | codex/qmaps-web-origin-consistency | réponse perdue reproduite avec le SDK et 89 tests ciblés verts | garder la référence de catégorie et confirmer les champs exacts avec une relecture GET | vérifier le module Web servi et reprendre le parcours administrateur autorisé

2026-12-12 | Codex | codex/qmaps-web-origin-consistency | événement signé simulé reproduit et transactions concurrentes vérifiées | garder le reçu Stripe d’un événement tardif et préserver l’abonnement de remplacement | vérifier la CI de la migration 057 et exercer la recette fournisseur uniquement en préproduction Sandbox autorisée

2026-12-12 | Codex | codex/qmaps-api-receipt-gate | PostgreSQL jetable et rollback vérifiés | confirmer l’attribution actuelle d’une revendication approuvée seulement pour un compte QMAPS actif et garder la décision historique | vérifier la CI de la migration 055 et la livraison autorisée de l’API

2026-12-12 | Codex | codex/qmaps-api-receipt-gate | faux succès du contrôle reproduit et 104 tests ciblés verts | vérifier le refus anonyme de la route de reçu entre deux lectures exactes du SHA de l’API | utiliser le mode claim-receipt lors de la livraison autorisée

2026-12-12 | Codex | codex/qmaps-api-receipt-gate | lecture Classic différée reproduite et 77 tests ciblés verts | isoler Mon activité par compte, annuler les anciennes lectures et permettre de relire les avis | vérifier le module Web servi et reprendre la lecture connectée autorisée

2026-12-12 | Codex | codex/qmaps-api-receipt-gate | réponse discordante reproduite et corrigée dans Chromium en boucle locale | comparer l’identifiant du reçu à la session de l’adresse Checkout avant le transfert | vérifier le Web servi puis Checkout et webhook dans la préproduction Sandbox autorisée

2026-12-12 | Codex | codex/qmaps-public-refusal-proof | PostgreSQL jetable et reprise Web vérifiés | conserver le motif exact du refus de revendication lors du rejeu lié au même compte et à la même demande | confirmer la CI et le SHA de l’API livrée par la voie autorisée

2026-12-12 | Codex | codex/qmaps-public-refusal-proof | défaut reproduit avec le SDK Classic et test vert | paginer les projets par date et identifiant, reprendre la lecture de la même page et isoler les comptes | vérifier le module Web servi puis la lecture du compte administrateur autorisé

2026-12-12 | Codex | codex/qmaps-public-refusal-proof | retour arrière reproduit dans Chromium en boucle locale | libérer les commandes de facturation et garder le forfait pendant la relecture du statut | vérifier le Web servi et réserver Checkout et webhook au Sandbox autorisé

2026-12-12 | Codex | codex/qmaps-public-refusal-proof | deux faux reçus reproduits et 43 tests ciblés verts | exiger le JSON exact du refus et une réponse sans cache sur les routes de session et de revendication | vérifier le refus anonyme sur les deux domaines

2026-12-12 | Codex | codex/qmaps-qa-session-revocation | PostgreSQL jetable rouge puis vert | retirer la dernière commodité éditable héritée et garder la révision, les libellés hors catalogue et la provenance | vérifier la CI de la migration 054 et le SHA de l’API livrée

2026-12-12 | Codex | codex/qmaps-qa-session-revocation | faux reçu 204 reproduit avec le SDK Classic | confirmer la fiche, le propriétaire et les champs édités dans le tableau de bord, relire le résultat en gardant le brouillon | vérifier la CI et le module Web servi

2026-12-12 | Codex | codex/qmaps-qa-session-revocation | six révocations et faux 204 vérifiés sur PostgreSQL jetable | relire l’ancien cookie de chaque session connectée sur son domaine avant de certifier la révocation | vérifier la CI et reprendre les parcours connectés avec les comptes autorisés

2026-12-12 | Codex | codex/qmaps-qa-session-revocation | changement de tarif reproduit et reçu signé hors réseau vert | projeter le forfait Stripe actuel et garder le forfait d’origine du reçu Checkout | vérifier la CI Edge exacte et la recette du fournisseur en préproduction Sandbox autorisée

2026-12-15 | Codex | codex/qmaps-classic-approval-transaction → PR #412 | PR #412, conflit de journal résolu localement | regrouper les deux reçus Classic sans toucher au code ni à la migration | vérifier la CI et attendre la décision de livraison Classic

2026-12-12 | ChatGPT | codex/qmaps-classic-approval-transaction → PR #412 | PR · 42 tests ciblés réussis (Bun) | conserver la pagination de #439 et la vérification de session pendant une décision Classic | vérifier la CI puis la transaction en base avant livraison Web

2026-12-12 | Codex | codex/qmaps-classic-approval-transaction | PostgreSQL, PostgREST et 249 tests Web isolés verts | utiliser le reçu atomique pour l’ancienne file Classic, avec relecture GET ou reprise explicite | confirmer la CI du brouillon et la migration Classic autorisée avant publication du Web

2026-12-12 | Codex | codex/qmaps-history-revision | PostgreSQL jetable et 373 tests ciblés verts | rétablir la correction de l’histoire avec une révision héritée exacte et reprendre le même Checkout après un conflit Stripe en cours | contrôler la CI exacte et le Web servi, puis vérifier le serveur et Stripe Sandbox via les voies autorisées

2026-12-12 | Codex | codex/qmaps-owner-calendar-admin-read | défauts reproduits, PostgreSQL jetable et 81 tests Web verts | accepter les deux calendriers des heures spéciales, relire une liste Classic indisponible et vérifier le contrat Node avant Checkout Sandbox | contrôler la CI exacte et les fichiers Web servis, puis vérifier l’API et le Sandbox via les voies autorisées

2026-12-12 | Codex | codex/qmaps-node-sandbox-order | ordre incohérent reproduit et vérifié contre les tests HTTP | vérifier la concurrence Checkout avant paiement de test, puis terminer cette session et rapprocher la rediffusion du webhook | confirmer CI et garder la recette fournisseur sur préproduction Sandbox autorisée

2026-12-12 | Codex | codex/qmaps-profile-name-revision | conflit entre onglets reproduit et 62 tests ciblés verts | conserver le nom du profil modifié entre-temps et permettre la relecture du dernier état sans perdre le brouillon | confirmer CI et le module Web servi

2026-12-12 | Codex | codex/qmaps-profile-name-revision | faux reçu d’ajout de zone et retrait silencieux reproduits | confirmer les ajouts et retraits de zones et catégories pour la fiche sélectionnée, offrir une relecture GET | confirmer CI et le module Mes services servi

2026-12-12 | Codex | codex/qmaps-owner-category-transfer-receipt | faux reçu vide reproduit dans PostgreSQL jetable et 51 tests ciblés verts | relire la propriété et l’ensemble vide dans la transaction après l’appel de retrait gardé | confirmer CI, vérifier le SHA public de l’API lorsque sa livraison autorisée aboutit

2026-12-12 | Codex | codex/qmaps-moderation-note-receipt | faux reçu 204 reproduit et 113 tests ciblés verts | conserver la note de modération jusqu’au reçu exact, relire le même identifiant et conserver cet identifiant en cas de nouvel envoi volontaire | vérifier la CI et le module Web servi

2026-12-12 | Codex | codex/qmaps-moderation-note-receipt | faux reçu 204 reproduit avec le SDK Classic | vérifier le reçu d’histoire de la même fiche et permettre une relecture GET en gardant la saisie | vérifier la CI et les entrées Informations et Vitrine

2026-12-12 | Codex | codex/qmaps-owned-edit-barrier | faux échec reproduit avec 3,5 secondes de latence et scénario PostgreSQL jetable corrigé | attendre que le PID du transfert bloque réellement l’édition avant de valider la transaction | confirmer la CI du test sur le commit et le Web servi

2026-12-12 | Codex | codex/qmaps-owner-inactive-categories | 400 reproduit puis passage à 200 sur le même PostgreSQL de recette | préserver ou retirer les associations inactives existantes, contrôler l’activité des nouveaux liens et la version de la fiche | confirmer CI, puis vérifier la migration 053 et le SHA de l’API servie par la voie autorisée

2026-12-12 | Codex | codex/qmaps-qa-release-recheck | bascule simulée reproduite et six scopes contrôlés | revérifier le SHA après les lectures connectées client, commerçant et administrateur | contrôler la CI et attendre les preuves des comptes QA autorisés

2026-12-12 | Codex | codex/qmaps-qa-release-recheck | perte du brouillon Classic reproduite et 68 tests ciblés verts | confirmer le même compte, la même fiche et le contenu de la demande, puis proposer une relecture GET si le reçu est incertain | contrôler la CI et le Web servi

2026-12-12 | Codex | codex/qmaps-owner-legacy-attributes | conflit reproduit sur PostgreSQL jetable et 63 tests Web ciblés verts | conserver les paiements, langues et éléments d’accessibilité historiques du propriétaire après contrôle de la version | vérifier la CI exacte et le Web servi, puis le SHA de l’API candidate si la voie de livraison existante aboutit

2026-12-12 | Codex | codex/qmaps-admin-category-edit-receipt | trois faux succès reproduits et 20 tests ciblés verts | confirmer la catégorie et tous les champs édités avant d’annoncer et journaliser la modification Classic | vérifier CI et module Web servi

2026-12-12 | Codex | codex/qmaps-onboarding-resume-read | quatre échecs reproduits et 42 tests ciblés verts | attendre le brouillon et les catégories confirmés avant d’ouvrir la reprise du portail marchand Classic, garder la création sur un vide confirmé | vérifier CI et le module Web servi

2026-12-12 | Codex | codex/qmaps-audit-release-candidate | écart de révision reproduit sur PostgreSQL jetable et 11 tests CLI verts | auditer la base ciblée avec les fichiers du candidat, vérifier le registre restauré avec son script et utiliser le migrateur Compose existant | confirmer la CI avant le précontrôle opérateur

2026-12-12 | Codex | codex/qmaps-quotes-per-business | blocage multifiches reproduit et 31 tests ciblés verts | vérifier par commerce les réponses à un projet Classic et conserver le brouillon après un reçu incertain | vérifier CI et Web servi avant recette connectée

2026-12-12 | Codex | codex/qmaps-backup-migration-receipts | archive divergente reproduite puis refusée sur PostgreSQL jetable | confirmer les instants d’application du registre à la microseconde, indépendamment du fuseau | vérifier la CI du candidat avant utilisation du vérificateur opérateur

2026-12-11 | Codex | codex/qmaps-node-portal-eligibility | rouge puis vert Web et PostgreSQL jetable | conserver le vrai statut propriétaire Node et afficher le portail seulement si le reçu privé confirme une référence Stripe admissible, sans identifiants ni nouveaux droits | intégrer après P1/P2; vérifier la CI du candidat et déployer le contrat API compatible avant le Web, sans prétendre à une recette Stripe Sandbox

2026-12-11 | Codex | codex/qmaps-ci-disposable-ports | rouge puis vert avec ports TCP réels et CLI simulée | isoler les ports et l’identité du job Supabase local, propager PGPORT et arrêter seulement sa pile | confirmer le job complet GitHub, aucune configuration de production modifiée

2026-12-11 | Codex | codex/qmaps-classic-new-review-receipt | faux succès reproduit et 64 tests ciblés verts | confirmer l’enregistrement Classic par reçu exact ou relecture du compte et de la fiche sans rejouer ni annoncer une publication | vérifier la CI et le Web servi sans publier d’avis en production

2026-12-11 | Codex | codex/qmaps-owner-catalogue-column-readiness | double faux signal 200 reproduit, PostgreSQL jetable vert et 022 inchangé | lier la santé API au catalogue propriétaire et au profil réellement lisibles sous droits colonne | contrôler la CI sur le candidat puis distinguer la livraison API du Web

2026-12-11 | Codex | codex/qmaps-admin-photos-read | quatre régressions reproduites et 32 tests ciblés verts | distinguer par onglet les photos Classic chargées, vides et indisponibles, relancer en lecture seule et annuler l’ancienne lecture au changement de compte | vérifier CI et Web servi sans retirer de média en production

2026-12-11 | Codex | codex/qmaps-exact-withdrawn-claim-replay | rouge puis vert PostgreSQL et 166 tests Web verts | garder le reçu exact de retrait lors du rejeu borné, sans changer le vrai refus ni le contrat 022 | confirmer la CI du candidat puis vérifier le SHA API séparément du Web

2026-12-11 | Codex | codex/qmaps-customer-media-scope | effets tardifs reproduits et 16 tests ciblés verts, avec changement de compte | empêcher un ancien téléversement de changer l’écran ou le brouillon après navigation, sans modifier l’envoi déjà lancé | vérifier le Web servi sans envoyer de média en production

2026-12-11 | Codex | codex/qmaps-additions-honest-history | deux états trompeurs reproduits, 69 tests ciblés verts et build vérifié | ne pas inventer un compteur ni un historique des ajouts Classic; conserver les routes d’annuaire et de soumission ainsi que les reçus existants | vérifier le Web servi sans nouvelle écriture

2026-12-11 | Codex | codex/qmaps-classic-basic-info-receipt | faux succès reproduit et 56 tests ciblés verts | confirmer le nom, le téléphone et le site Web Classic sur reçu exact, conserver la saisie et relire sans écriture | vérifier CI et Web servi, sans recette connectée en production

2026-12-11 | Codex | codex/qmaps-exact-claim-rejection | reçu exact masqué reproduit, 176 tests ciblés verts et build vérifié | conserver le refus de cette tentative si le statut courant ne peut pas être relu, sans envoyer une nouvelle demande | intégrer et vérifier le Web servi séparément de la recette connectée locale

2026-12-11 | Codex | codex/qmaps-classic-special-hours-receipt | faux succès reproduit et 69 tests ciblés verts, dont la Vitrine | confirmer le calendrier exact des heures spéciales Classic pour la fiche et le propriétaire, avec relecture GET séparée | vérifier la CI et le Web servi, sans sauvegarde de production

2026-12-11 | Codex | codex/qmaps-business-info-ownership | rouge confirmé et 39 tests ciblés verts | distinguer une lecture refusée ou indisponible d’une liste vide confirmée dans Informations de l’entreprise Classic et permettre de relire sans écriture | intégrer puis vérifier le SHA Web servi, sans revendiquer une recette connectée en production

2026-12-11 | Codex | codex/qmaps-served-web-receipt | bascule incomplète reproduite en recette, 49 tests ciblés verts | relire le SHA avant et après l’HTML et les modules Web réellement servis sur les deux domaines | vérifier la CI et utiliser le contrôle public sans session ni écriture

2026-12-11 | Codex | codex/qmaps-owner-transfer-conflict-recovery | blocage reproduit, 2 609 tests Web verts | relire la file après le refus métier exact d’un transfert, sans réarmer une décision incertaine ni rendre l’approbation indisponible possible | vérifier la CI exacte et distinguer le Web servi de l’API en production

2026-12-11 | Codex | codex/qmaps-project-requests-api → #378 | deux régressions PostgreSQL reproduites et corrigées, API-only | canonicaliser les UUID et vérifier le reçu dans la transaction; migration 051 facultative en l’absence du schéma Classic | vérifier la CI exacte, garder le Web Classic et ne pas déclarer les historiques migrés

2026-12-11 | Codex | codex/qmaps-claim-pending-withdrawal | cinq régressions reproduites et 177 tests ciblés verts, puis course de recette fermeture/reçu reproduite et corrigée (50 tests ciblés verts) | relire compte et fiche après le reçu exact afin de permettre le retrait volontaire sans rejouer l’envoi | vérifier la CI et les modules servis séparément de la lecture connectée

2026-12-11 | Codex | codex/qmaps-consent-gate → #379 | smoke Chromium rouge puis vert, refus réel et aucun état de suivi optionnel | conserver le parcours invité après refus et l’appliquer à l’ancien build sans panneau | confirmer la CI exacte et le Web servi, sans validation juridique ni suivi de production

2026-12-11 | Codex | codex/qmaps-classic-claim-active-listing | cinq régressions reproduites, 54 tests ciblés et PostgreSQL jetable verts | interdire l’approbation Classic quand la fiche n’est plus active à la relecture, garder le refus possible et ne pas annoncer d’attribution sans reçu | vérifier la CI et les modules servis, sans décision de production

2026-12-10 | ChatGPT — QMAPS business_mail API | codex/qmaps-business-mail-api | active, API-only sans bascule Web | exposer l’Inbox Classic via l’API QMAPS indépendante avec capacité détectée, reçus d’envoi idempotents, isolation client/marchand et garde customer-first; conserver BusinessMailbox.tsx Classic tant que identité/import historique ne sont pas prouvés | CI PostgreSQL/API sur schéma Classic jetable, puis revue; aucun déploiement/SQL LIVE ni paiement

2026-12-10 | Codex | codex/qmaps-classic-attributes-receipt | faux succès 204 reproduit, 23 tests ciblés et PostgreSQL jetable verts | conserver la saisie Classic si la fiche, le propriétaire ou les trois listes ne sont pas confirmés; proposer une relecture sans rejouer la sauvegarde | contrôler la CI et le Web servi, sans écriture de production

2026-12-10 | Codex | codex/qmaps-keep-classic-messaging | cinq régressions reproduites, 55 tests ciblés verts | maintenir les routes, la session et les historiques Classic après la fusion #373, sans toucher l’API indépendante ni la migration 049 | vérifier la CI et le Web; réintroduire le client indépendant après un trajet de transition vérifié

2026-12-10 | Codex | codex/qmaps-independent-messaging-notifications-rebased → #373 | 2 572 tests Web et parcours HTTP PostgreSQL jetable verts; CI exacte à relancer | préserver le reçu du fil sans relecture immédiate; lire la disponibilité 049 sous le rôle normal sans élargir les droits | contrôler le nouveau head, conserver le port en recette tant que le Web ne protège pas l’ancien parcours et que l’historique Classic n’est pas repris

2026-12-10 | ChatGPT — QMAPS conversations/notifications | codex/qmaps-independent-messaging-notifications-rebased → PR à ouvrir | active | Port client Messages + Notifications/compteurs à l'API QMAPS indépendante; migration 049, routes account-bound, reçus idempotents, privilèges SQL minimaux, tests PostgreSQL/API et UI; polling 30s, historique des 500 messages récents signalé. Rebasé sur main après #371; scope exclut business_mail/BusinessInbox Classic. Identité Classic→QMAPS, import/parité des conversations et notifications historiques non démontrés; zéro Supabase global non atteint. Aucun SQL/déploiement LIVE, aucun paiement. | next: ouvrir PR depuis branche rebased et vérifier CI; obtenir plan opérateur d'import et provisioning identités; backup/registre avant migration et vérification live

2026-12-10 | Codex | codex/qmaps-classic-admin-review-delete-receipt | faux succès 204 reproduit, 25 tests ciblés et PostgreSQL jetable verts | annoncer la suppression Classic uniquement pour le reçu de l’avis exact et de la version affichée, sinon relire sans répéter le DELETE | confirmer les contrôles GitHub, puis le Web servi sans écriture de production

2026-12-10 | Codex | codex/qmaps-go-no-go-test-position | 42 tests ciblés et rejeu d’une sortie Vitest réelle verts | conserver le premier emplacement du test en échec sans copier les valeurs, titres ni lignes source; décision NO-GO inchangée | confirmer la CI exacte et l’état Web par la voie automatique existante, sans toucher à l’hébergement

2026-12-10 | ChatGPT — QMAPS CI post-fusion | code #369 1120eaaaaa0d18a0709f109bcfb47b9117101387; main notes 5bf12e72e8bd390b7c06bbf41df5d7af9facad63 → issue #17 | blocked: CI GO/NO-GO en attente de rejeu | CI #48660057631 a échoué au step go:no-go:json (NO-GO, 3/4; Tests interne: Vitest failed suites src/test/ownedWaitlistForm.test.tsx); lint, TypeScript, premier Test, Chromium, Launch checks, build et snapshot sont passés. Le script a relancé bun run test et ne révèle que le chemin de la suite. Relance failed jobs acceptée; run encore queued au dernier contrôle. API #48660057643 et parcours #48660057753 success. CI docs push #48660790429, API #48660790870 et parcours #48660790358 queued. Pas de correction sans reproduction; pas de LIVE/deploy/paiement. | next: confirmer le rejeu #48660057631 et les runs docs; diagnostiquer la suite si elle échoue encore; garder le statut NO-GO jusqu'à toutes les vérifications

2026-12-10 | ChatGPT — checkpoint finalisation QMAPS | main 1120eaaaaa0d18a0709f109bcfb47b9117101387 → issue #17 | blocked: LIVE finalization / accès opérateur | Réconciliation du HEAD et scopes: #369 fusionnée; CI #48660057631 + API/PostgreSQL #48660057643 encore in_progress au relevé, parcours #48660057753 success. Les trois workflows du parent f1ccf9d (48650926022, 48650925977, 48650926197) sont verts. Dernier reçu live disponible #17 comment 7600900846 (2026-12-10 21:31:39Z): web f1ccf9d sur qmaps.ca/www, API 8e6ffa9, contrôles anonymes bornés; aucune nouvelle validation publique dans cette session. Accès Coolify/Compose, shell DB, registre et backup/restore absents; workflow manual non dispatchable; QA secrets, Stripe Sandbox, signatures natives, magasins et SLA propriétaires non disponibles; Drive non accessible. Aucun paiement, SQL/déploiement LIVE, secret, écriture métier, signature ou soumission. Notes handoff/status/task queue actualisées; aucune PR #349/#347 ni scope parallèle modifié. | next: confirmer les runs post-merge #369; demander l'accès opérateur qmaps-api-postgresql, lire registre + backup restauré, déployer SHA approuvé et rejouer contrôle public/QA; achever zéro-Supabase, Stripe Sandbox isolé, signature/distribution native, support/SLA et signoff; email « TERMINÉ — QMAPS » seulement après preuve complète

2026-12-10 | Codex | codex/qmaps-own-review-history | 127 tests Web ciblés, Chromium et PostgreSQL jetable verts | relire ses avis depuis le compte QMAPS indépendant, sans révéler les fiches inaccessibles ni ouvrir une écriture | vérifier le Web servi séparément de la migration API 048

2026-12-10 | Codex | codex/qmaps-public-review-filter | 51 tests ciblés, 2 558 tests Web intégrés et Chromium isolé verts | filtrer par note les avis chargés de la fiche publique et développer les textes longs sans nouvelle requête | vérifier le code servi et lire les avis publics sans écriture de production

2026-12-10 | Codex | codex/qmaps-listing-moderation-receipt | 190 tests Web ciblés, 2 555 tests Web et Chromium isolé verts | relire le reçu exact du même administrateur après modération de fiche ou d’éditeur, sans renvoyer la décision | vérifier séparément le Web servi et la migration API 047

2026-12-10 | Codex | codex/qmaps-merchant-menu-completeness | 61 tests ciblés et 2 548 tests Web intégrés verts | compléter le menu seulement avec un article nommé et disponible de la fiche exacte, sans afficher de pourcentage si la lecture est incertaine | vérifier la présence du correctif Web en ligne sans lecture connectée ni écriture

2026-12-10 | Codex | codex/qmaps-merchant-stats-tab | 16 tests ciblés, TypeScript et build verts | remplacer les chiffres et projections fictifs de l’onglet Stats par les événements de la fiche exacte | vérifier le code Web servi sans inventer de mesures ni écrire en production

2026-12-10 | Codex | codex/qmaps-merchant-home-read | 28 tests marchands ciblés et 2 536 tests Web verts | distinguer erreur de lecture, changement de compte et liste vide confirmée dans l’accueil marchand | vérifier le code servi après CI sans écrire ni tenter de connexion en production

2026-12-10 | Codex | codex/qmaps-merchant-measured-performance | 25 tests marchands ciblés verts, avec reproduction des métriques fictives | retirer les indicateurs de performance non mesurés et garder les événements réels sur 7 jours | confirmer en CI et vérifier le code servi sans simuler de trafic ni connecter un compte de production

2026-12-10 | Codex | codex/qmaps-correct-menu-draft | 166 tests Web ciblés, Chromium isolé et PostgreSQL jetable verts | corriger le contenu et le prix CAD d’un article encore masqué, sans le publier ni réémettre un enregistrement incertain | confirmer en CI puis vérifier séparément le Web servi et la capacité API 046

2026-12-10 | Codex | codex/qmaps-owner-menu-draft | 158 tests Web ciblés, Chromium isolé et PostgreSQL jetable cumulés 043–045 verts | créer puis relire l’article exact d’un menu en brouillon, sans affichage public ni renvoi d’une demande incertaine | confirmer en CI puis distinguer le SHA Web servi de la capacité API et de l’état public

2026-12-10 | Codex | codex/qmaps-owner-menu-availability | PostgreSQL jetable, Chromium isolé et Web ciblé verts | masquer ou remettre en ligne un article existant de sa propre fiche, sans modifier les champs ni rejouer l’écriture après une réponse incertaine | vérifier séparément le SHA Web servi et la capacité de l’API avec la migration 044

2026-12-10 | Codex | codex/qmaps-public-place-menu | 167 tests Web ciblés, PostgreSQL jetable et Chromium verts | afficher le menu public de la fiche indépendante en lecture seule, avec articles disponibles et prix réels | confirmer en CI le cumul 042–043 puis vérifier séparément Web, révision API et lecture menu

2026-12-10 | Codex | codex/qmaps-owner-operating-status | 206 tests ciblés, PostgreSQL jetable et Chromium verts | signaler une fermeture temporaire ou une pause saisonnière sur sa fiche déjà active, sans réactivation ni édition des horaires | confirmer en CI puis vérifier séparément le Web servi et la disponibilité de l’API 042

2026-12-10 | Codex | codex/qmaps-applicant-claim-withdrawal | 209 tests Web ciblés, PostgreSQL jetable et Chromium verts | retirer sa revendication encore en attente sans supprimer le dossier, renvoyer la demande ni changer l’attribution | confirmer en CI la compatibilité avec 040 puis vérifier séparément le Web servi et l’API 041

2026-12-10 | Codex | codex/qmaps-owner-storefront-action | 144 tests Web ciblés, PostgreSQL jetable et Chromium verts | gérer le bouton d’action de la Vitrine indépendante avec brouillon, publication explicite et relecture du bouton exact | confirmer en CI puis vérifier séparément le Web servi et l’API avec la migration 040

2026-12-10 | Codex | codex/qmaps-owner-gallery-cover-receipt | 2 448 tests Web et Chromium isolé verts | relire la couverture actuelle de la même galerie après une réponse incertaine sans renvoyer la sélection | vérifier le compte, la relecture de la première page et le Web servi sans écrire en production

2026-12-10 | Codex | codex/qmaps-admin-claim-decision-history | 171 tests Web ciblés, PostgreSQL jetable et Chromium verts | retrouver dans la console les décisions de revendication du même administrateur et relire le reçu exact sans écrire | confirmer en CI puis vérifier séparément le Web servi et la capacité de l’API avec la migration 039

2026-12-10 | Codex | codex/qmaps-public-listing-amenities | 242 tests Web ciblés et Chromium verts | afficher sur la fiche publique indépendante les commodités positives confirmées de la fiche exacte | vérifier le Web servi et distinguer l’affichage de recette des valeurs effectivement présentes en ligne

2026-12-10 | Codex | codex/qmaps-account-publisher-blocks | 178 tests Web ciblés, Node/PostgreSQL jetable et Chromium verts | gérer les éditeurs bloqués du compte Web indépendant avec confirmation et reçu exact, sans renvoyer de déblocage incertain | vérifier le nouveau parcours en recette et séparer SHA Web et disponibilité API en production

2026-12-10 | Codex | codex/qmaps-owner-transfer-initiation | 170 tests ciblés, PostgreSQL jetable et Chromium verts | créer dans la console indépendante une demande de transfert distincte pour une fiche et deux comptes vérifiés, sans changer l’attribution | confirmer en CI puis vérifier séparément le Web servi et la capacité de l’API avec la migration 038

2026-12-10 | Codex | codex/qmaps-customer-waitlist-cancellation | 113 tests ciblés, PostgreSQL jetable et Chromium verts | permettre au demandeur d’annuler sa demande d’attente exacte encore active, sans renvoyer une annulation incertaine | confirmer les trois CI et distinguer le Web servi de la capacité API en ligne

2026-12-10 | Codex | codex/qmaps-claim-rejection-reason | 165 tests Web ciblés, PostgreSQL jetable et Chromium verts | exposer un motif prédéfini de refus uniquement sur les reçus privés de la demande exacte, sans note interne ni renvoi | confirmer les trois CI puis vérifier séparément le Web et l’API en ligne

2026-12-10 | Codex | codex/qmaps-stripe-expired-owner-receipt | 118 tests ciblés et Node/PostgreSQL jetable verts | distinguer une expiration initiale Stripe vérifiée d’un abonnement simplement incomplet dans le reçu propriétaire | confirmer la migration 036 et le parcours signé simulé en CI, sans faux reçu Stripe Sandbox

2026-12-10 | Codex | codex/qmaps-waitlist-status-reload | 124 tests ciblés et Chromium isolé verts | relire après rechargement le reçu exact de liste d’attente du même compte et de la même fiche sans renvoyer la demande | confirmer la CI puis vérifier le Web servi et le refus invité

2026-12-10 | Codex | codex/qmaps-owner-transfer-review | 157 tests Web ciblés, PostgreSQL jetable et Chromium verts | examiner les transferts déjà en attente, verrouiller les parties et conserver un reçu privé sans renvoi | confirmer les trois CI puis vérifier séparément le Web et la présence de la migration 035 en ligne

2026-12-10 | Codex | codex/qmaps-classic-review-decision-receipts | 40 tests ciblés et contrat PostgreSQL isolé verts | confirmer le score, la visibilité et l’audit de chaque décision Classic sans rejouer une écriture incertaine | confirmer en CI et vérifier en lecture seule le code livré, sans attester l’accès administrateur Classic de production

2026-12-10 | Codex | codex/qmaps-special-hours-recovery | 142 tests ciblés et Chromium isolé verts | conserver les exceptions horaires saisies après relecture et vérifier le reçu exact avant une nouvelle tentative | confirmer la CI puis vérifier le Web livré et le refus anonyme sur les deux domaines

2026-12-10 | Codex | codex/qmaps-claim-queue-session-recovery | 189 tests ciblés verts | rendre privée la file de revendication après refus de session et retrouver le reçu exact puis la file du même admin sans renvoyer la décision | confirmer en CI puis vérifier le Web livré et les refus anonymes sur les deux domaines

2026-12-10 | Codex | codex/qmaps-closure-session-recovery | 151 tests ciblés et Chromium isolé verts | masquer les données de fermeture refusées, relire la file après vérification de la même session, écarter l’ancienne confirmation et ne rejouer aucune décision | confirmer la CI puis vérifier le Web servi et le refus anonyme sur les deux domaines

2026-12-10 | Codex | codex/qmaps-owner-post-edit | 163 tests Web ciblés, PostgreSQL jetable et Chromium verts | corriger une actualité déjà publiée, conserver son identité et protéger le contenu contre une modification concurrente | confirmer en CI puis vérifier séparément le Web servi et la présence de la migration API 034

2026-12-10 | Codex | codex/qmaps-moderation-session-recovery | 187 tests ciblés verts | rétablir les files de modération après vérification du même administrateur et relecture, sans réémettre de décision ni afficher les détails en cache lors d’un refus | confirmer en CI puis vérifier le Web servi et les refus anonymes, sans connecter de compte de production

2026-12-10 | Codex | codex/qmaps-moderated-review-aggregates | tests PostgreSQL et HTTP jetables verts | exclure des notes publiques les avis masqués ou en examen et corriger les totaux concernés sans effacer les avis | confirmer l’upgrade, la reprise sans réapplication et le retour à l’image précédente en CI, puis vérifier séparément Web et API en ligne

2026-12-10 | Codex | codex/qmaps-private-own-review | 127 tests Web, 25 tests Node et PostgreSQL jetable verts | retrouver en lecture seule son avis non public sans l’exposer dans la communauté ni à un autre compte | confirmer la CI et contrôler séparément la version servie et la disponibilité de l’API

2026-12-10 | Codex | codex/qmaps-owner-verified-address-heading | 191 tests ciblés verts | remettre la ville et la rue confirmées dans l’entête du bon commerce sans autre requête | confirmer en CI puis distinguer le code déployé de la recette positive avec une session commerçant

2026-12-10 | Codex | codex/qmaps-owner-post-withdrawal | 154 tests ciblés, PostgreSQL jetable et Chromium verts | retirer l’actualité exacte d’un commerce autorisé et relire un reçu incertain sans réémettre l’écriture | confirmer en CI puis vérifier séparément le Web servi et la capacité de l’API avec la migration 032

2026-12-10 | Codex | codex/qmaps-public-listing-hours | 138 tests ciblés et Chromium verts | montrer sur la fiche publique les horaires saisis par le commerçant, sans requête supplémentaire ni état ouvert déduit | confirmer en CI et distinguer l’affichage testé en recette des valeurs réellement retournées en production

2026-12-10 | Codex | codex/qmaps-exact-claim-receipt → PR #332 | 154 tests ciblés, PostgreSQL jetable et Chromium verts | retrouver le reçu de la demande exacte quand la réponse à l’envoi se perd, sans second envoi ni divulgation des coordonnées | confirmer en CI et distinguer le SHA Web servi de l’API requise par la migration 031

2026-12-10 | Codex | codex/qmaps-owner-review-pages | 157 tests ciblés, PostgreSQL jetable et Chromium verts | permettre au propriétaire de parcourir les avis plus anciens et de relire la réponse exacte, sans renvoi | confirmer en CI puis vérifier le Web séparément de l’API et conserver le parcours existant si l’API ne signale pas la pagination

2026-12-10 | Codex | codex/qmaps-review-customer-recovery | 150 tests ciblés et Chromium verts | conserver l’avis visible du client dans la liste bornée et bloquer la répétition d’un envoi sans reçu | confirmer les règles de liste et de modération sur PostgreSQL jetable et vérifier le Web sans écriture en production

2026-12-10 | Codex | codex/qmaps-merchant-selected-grant | 107 tests ciblés et Chromium verts | fermer l’éditeur marchand quand une liste de commerces relue confirme la perte de la fiche sélectionnée, garder le brouillon et permettre un retour explicite | vérifier la recette isolée, le Web servi et les refus invités sans écrire en production

2026-12-10 | Codex | codex/qmaps-connected-scope-recovery | 223 tests ciblés et trois parcours Chromium verts | reprendre le catalogue marchand sur le compte vérifié, attendre la fiche exacte avant l’avis et aligner la liste d’attente sur la relecture d’une demande | vérifier les liens invités et le SHA Web séparément de l’API, sans rejouer une écriture

2026-12-10 | Codex | codex/qmaps-canonical-public-contact | 125 tests ciblés et Chromium verts | afficher sur la fiche publique canonique le téléphone et le site déjà publics dans l’annuaire et issus de l’éditeur commerçant, sans autre requête | confirmer l’enregistrement et l’effacement sur PostgreSQL jetable, puis vérifier le Web servi séparément de l’API

2026-12-10 | Codex | codex/qmaps-linked-listing-recovery | 142 tests ciblés verts | reprendre le suivi privé d’une revendication sur une fiche masquée après refus de session et retenir le formulaire photo tant que la fiche exacte n’est pas confirmée | vérifier les deux liens sur le Web servi, sans relecture connectée non autorisée ni écriture en production

2026-12-10 | Codex | codex/qmaps-stripe-terminal-receipt | vérifications ciblées vertes | ajouter au contrat HTTP et PostgreSQL le reçu terminal et le rejeu d’une résiliation signée avec le fournisseur simulé de recette | valider dans la pile CI jetable et ne pas confondre ce reçu avec une livraison du vrai Stripe Sandbox

2026-12-10 | Codex | codex/qmaps-console-session-recovery | 122 tests ciblés et Chromium verts | rattacher la vue d’ensemble de la console au compte vérifié et rétablir la relecture après expiration ou changement de session sans renvoyer de décision | valider en CI l’API et les rôles dans la pile jetable, puis vérifier séparément le Web et le SHA API public

2026-12-10 | Codex | codex/qmaps-public-business-history | trois nouveaux cas échouent sur la base puis 101 tests ciblés verts | afficher le récit public et l’année de fondation de la fiche indépendante, sans ajouter de requête, et vérifier la lecture canonique après mise à jour ou retrait dans la pile jetable | en production ne vérifier que les lectures anonymes et l’omission si l’API servie ne fournit pas ces champs

2026-12-10 | Codex | codex/qmaps-stripe-routing-smoke | six refus GET confirmés dans l’image API jetable en CI | isoler le test de reprise d’une publication de la lecture d’abonnement en arrière-plan qui a fait échouer la première CI Web | relancer les contrôles et distinguer ce routage du Checkout et du webhook du fournisseur Sandbox

2026-12-10 | Codex | codex/qmaps-owner-review-entry | 84 tests ciblés verts | ouvrir les avis depuis chaque fiche du catalogue propriétaire indépendant | vérifier le Web livré et réserver la relecture connectée aux comptes autorisés

2026-12-10 | Codex | codex/qmaps-owner-editor-readonly | 87 tests ciblés verts | distinguer neuf refus invités, relecture propriétaire et SHA API servi | valider la pile jetable en CI puis utiliser le mode sur une API déployée et un compte marchand autorisé

2026-12-10 | ChatGPT — correction projection provenance | fix/qmaps-public-provenance-cohort-20261210 → PR #319 | active | Reprise #315 : CI head 583e2c72 échouait dans le job PostgreSQL/API, assertion de test trop stricte après mutation attendue boolean/single/multi; projection main confirme déjà whitelist source/licence/external_id et préservation privée. Nouvelle branche créée depuis main 6456c2cd (0 behind), ajoute cohort uniquement source mtl_food + regex municipale, test vérifie projection expurgée et conservation complète des métadonnées privées tout en admettant les valeurs amenities modifiées. Aucun SQL/deploy/Stripe LIVE | prochaine étape: CI exacte #319, corriger les derniers défauts; ensuite certifier registre/backup-restore/QA API LIVE via Coolify opérateur Matt, avis marchands et Stripe dédié.

2026-12-10 | Claude | taktak/qmaps-classic-attributs-20261210 → PR #317 | done | parité Classic: DERNIÈRE section attributs (migr 030, payment_methods/languages/accessibility gardés, comparaison version attendue par ENSEMBLE, projection publique) fusionnée d92853ae; CI 3/3 verte au 1er essai, web livré sur 3 domaines, gate 48/48 exit 0; prouvé pile jetable+CI (migr 030 fraîche=30 entrées registre, pilote live vert, 2223 tests web, typecheck/build OK, launch 16/16) | fuite provenance déjà corrigée sur main (vérifié), non dupliquée; #315 étend au cohort | 9/9 sections Classic portées (contact/adresse/catégories/horaires/heures-spéciales/histoire/commodités/attributs + nom/description) → zéro Supabase atteint pour l'éditeur fiche; reste côté Matt: déploiement API LIVE (reste 8e6ffa9), QA, Stripe réel, signature/boutiques, Coolify

2026-12-10 | Claude | taktak/qmaps-classic-commodites-20261210 → PR #314 | done | section commodités Classic→indépendante (migr 029, fusion qui PRÉSERVE qmaps_directory_import) fusionnée 55a83c8b, web livré, gate 48/48 à 01:31; prouvé pile jetable+CI; suite marchand verte au rerun (collision port 54322 transitoire) | NOTÉ: fuite préexistante — directory.mjs expose attributes brut (internal_note) publiquement, à corriger séparément | reste côté Matt: QA, Stripe, signature/boutiques, Coolify; sections Classic restantes: attributs (histoire=#312 faite)

2026-12-09 | ChatGPT — reprise Classic | main → #312/#313/#314 | Histoire fusionnée, commodités en conflit | #312 head 6ebe44a953d0f8e2799277f39cdaf420b10b5465 : CI 48446397776, parcours 48446397758, PostgreSQL/API 48446397771 tous SUCCESS; fusion squash 5201812ca242ac71d73e131e33c03e1b6007e9a2. #313 et #314 sont deux candidats concurrents pour 029; après fusion #312 GitHub indique mergeable=false pour les deux. Ne pas fusionner les deux ni écraser 028. #314 signale exposition publique possible de qmaps_directory_import/internal_note/internal via directory.mjs : corriger par projection publique explicite sans effacer la provenance stockée. | Réconcilier un seul candidat 029 avec main, comparer tests et contrats des deux, préserver les apports uniques, CI 3/3 sur head exact, puis attributs et audit de projection publique. Aucun SQL LIVE ni déploiement API, aucune action Play/IARC; pas de courriel de fin.

2026-12-10 | ChatGPT — reprise QMAPS | taktak/qmaps-classic-histoire-20261210 → PR #312 | PR ouverte, CI à déclencher | Histoire Classic portée à l’API PostgreSQL indépendante : migration additive 028, fonction SQL verrou/version sur année + récit, validation 1000→année courante et texte ≤2000 caractères, préservation du texte hérité, GET/PUT, projection publique, éditeur OwnedWorkspace, tests unitaires/composant/HTTP; aucun SQL ni déploiement LIVE | prochaine étape: déclencher/valider CI exacte (lint/typecheck/Vitest/build/Chromium/PostgreSQL upgrade-rollback/parcours marchand), corriger si besoin, puis fusionner si vert; ensuite commodités (préserver qmaps_directory_import), attributs, certification API LIVE après accès Matt2026-12-09 | ChatGPT — reprise QMAPS | taktak/qmaps-classic-heures-speciales-20261209 → PR #310 | done | section heures spéciales Classic→API PostgreSQL indépendante fusionnée en 28bac975; migration additive 027, dates civiles, fermetures, 1–2 plages, notes, passages à minuit, routes GET/PUT gardées, éditeur OwnedWorkspace, projection publique; CI, tests, typecheck, build, Chromium, PostgreSQL/API upgrade-rollback et parcours marchand/invité verts sur head 6501eba8 | prochaine étape: section histoire; ensuite commodités (préserver qmaps_directory_import), attributs; certification API LIVE après accès opérateur Matt, backup/restore et audit registre
2026-12-09 | Claude | taktak/qmaps-classic-horaires-20261209 → PR #308 | done | section horaires Classic→indépendante (migr 026, hours_json + résumé, passage à minuit) fusionnée 9762fabe, web livré, gate 48/48 à 23:52; prouvé pile jetable+CI | reste côté Matt: QA, Stripe réel, signature/boutiques, accès Coolify; sections Classic restantes: horaires spéciaux, histoire, commodités, attributs

2026-12-09 | Taktak | main → issue #17 / journal Drive | blocked at step 1: no authenticated Coolify/Compose execution channel | Re-read GitHub WORKLOG, AGENT_HANDOFF, PROJECT_STATUS, backup/registry runbook, migrations 021 and 023–025, Compose and apply/restore scripts; re-read canonical Drive launch journal. Latest main commit da571cc3; no open PRs. Verified source files 023-owner-place-contact.sql (blob ea1824ba), 024-owner-place-address.sql (762eb27c), 025-owner-place-categories.sql (34029043); all are transactional SECURITY DEFINER functions with EXECUTE restricted to authenticated and guarded owner/version semantics. Compose confirms qmaps-migrate runs apply-upgrades.sh before qmaps-api; this does not prove LIVE migration state. Production step 1 NOT executed: no Coolify authenticated session, Docker/psql shell or authorized host execution exposed. Therefore no pg_dump, no restore control, no registry read, no migrations applied, no API deploy. Last recorded LIVE API 8e6ffa9; prior public gate 48/48 and subscription 401 are historical receipts, not repeated now. The 4×404 were resolved in 7–8 Dec receipts, not newly rechecked. Stripe webhook remains documented 503 provider_not_configured; zero Supabase remains false; owner/admin acceptance and native signing/distribution remain open. No purchases, payments, external sends, Stripe key changes, production writes or Opera use. | Matt/operator must provide authenticated access to exact Coolify resource qmaps-api-postgresql and command execution; first run docker compose ps -q qmaps-db, read-only registry audit, pg_dump custom without purge, verify-backup.sh restore, compare registry; only then apply missing migrations and deploy approved API SHA.
2026-12-09 | Taktak | main → issue #17 / journal Drive | blocked: aucun accès opérateur Coolify/Compose dans cette session | Relecture fraîche du WORKLOG, AGENT_HANDOFF, runbook registre/sauvegarde, zéro-Supabase, readiness native, derniers commentaires #17 et journal Drive. Main observé b81a68b4; PR ouvertes: aucune. La demande initiale « API 021 + 48 contrôles » est partiellement dépassée: les reçus 7–8 déc. rapportent API 8e6ffa9 et gate 48/48, et les travaux serveur incluent 021/022; 023–025 sont portées côté Classic mais non certifiées appliquées LIVE. Aucun accès Coolify ou canal d'exécution Docker/Compose exposé ici; aucune sauvegarde, restauration, lecture du registre réel, migration ou redéploiement ne peut être honnêtement déclaré. Tentatives web directes pour /v1/release et /v1/health non accessibles dans cet environnement; pas de nouvelle preuve LIVE. Route subscription: les notes 7–8 déc. attestent 401 et gate 48/48, donc les anciens 4×404 sont résolus dans le dernier reçu, sans nouvelle répétition aujourd'hui. Stripe reste webhook 503 provider_not_configured; zéro-Supabase, QA propriétaire/admin, signatures et distribution native restent ouverts. Pas d'achat, paiement, écriture métier, modification Stripe, signature, envoi externe ou action Play/IARC. Yelp audit existe déjà; aucune duplication. | Geste requis: ouvrir une session opérateur Coolify sur le Compose qmaps-api-postgresql et fournir l'accès de lecture/commande au registre, backup pg_dump sans purge et restore; après comparaison migrations 021/022/023–025, déployer uniquement le SHA serveur approuvé et refaire release/health/routes + gate. Continuer parallèlement les lots Classic restants (heures, heures spéciales, histoire, commodités en préservant qmaps_directory_import, attributs).
2026-12-09 | ChatGPT — reprise Chat QMAPS API/parité Yelp | main `6756f86ec15f28512e53bbf4561855ec192a62c0` → issue #17 / journal Drive | audit repris, aucun déploiement ni SQL exécuté | État consolidé: #302–#307 fusionnées; #304 adresse (migr 024) et #306 catégories (migr 025) sont les tranches Classic récentes; main 6756f86 est un commit de clôture WORKLOG, la livraison Web attestée par le journal est b7cf3b34; dernière API documentée = 8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396 (preuves publiques 7 déc. et gate 48/48 le 8 déc., pas de nouvelle lecture LIVE dans cette reprise). La route billing/subscription n'est plus en 404 selon les reçus 7–8 déc. Le registre réel des migrations et la sauvegarde/restauration de production ne sont pas relus; Coolify demeure accès opérateur Matt. Prochaine tranche applicative indépendante: heures régulières, puis heures spéciales; ensuite histoire, commodités (préserver qmaps_directory_import), attributs. Yelp audit déjà versionné; Insights/Lead Assist restent spécification, pas livraison. Stripe webhook 503 provider_not_configured; QA propriétaire/admin, zéro Supabase et signature/boutiques restent ouverts. Interdits maintenus: aucun compte Play de révision, aucune acceptation IARC, aucune clé Android de remplacement, aucun paiement ou changement Stripe | prochaine étape: lire les contrats/écrans Classic d'horaires, concevoir la migration additive + routes/API + tests d'isolation/idempotence, CI sur SHA exact; ne pas prétendre API redéployée sans preuve Coolify
2026-12-09 | ChatGPT — reprise zéro Supabase | main → issue #17 / journal Drive | audit statique effectué, production bloquée | Relecture fraîche de WORKLOG.md, AGENTS.md, docs/TASK_QUEUE.md, docs/AGENT_HANDOFF.md, docs/qmaps-classic-zero-supabase-gap-2026-12-07.md, docs/production-sandbox-verification.md, docs/verification-authentifiee-qmaps.md, docs/app-store-readiness.md et du journal Drive QMAPS. Main observé au commit df38d65c0f31dd19dc5413835f16fbb30a4947a4 (WORKLOG précédent notait 6756f86). PR #302–#307 fusionnées; migrations Classic 023–025 déjà livrées pour contact/adresse/catégories. Recherche de code sur ce head confirme encore le SDK/client Supabase: Auth (src/hooks/useAuth.tsx, src/pages/Auth.tsx, src/pages/ResetPassword.tsx), PostgREST (useCollections, useConversations, useReports, useMerchantLeads, useProjectRequests, pages admin et autres), Storage (BusinessMediaUploader, MerchantPhotos, MerchantMenu, MerchantMarketplace, MerchantOverview, StartProjectSheet), Functions.invoke (MerchantBilling, MerchantBillingPlans, MerchantReviews, useReviewTrust, useAdminReviewModeration, PhoneOtpVerification). Les Edge handlers restent sous supabase/functions; ops/self-host décrit encore GoTrue/PostgREST/Storage/Functions/Studio. Zéro Supabase non atteint. Pas de modification code ni de migration production effectuée. Dernier reçu production documenté: web b7cf3b34 sur trois domaines, API 8e6ffa9; gate 48/48 daté 14:14 UTC; aucune preuve actuelle que 023–025 sont appliquées à l'API LIVE. L'accès Coolify et les secrets QA propriétaire/admin sont indisponibles dans cette session; pas de registre physique ni backup/restore de prod inspecté. Stripe: 503 provider_not_configured; compte QMAPS dédié et activation/KYC/bancaire réservés à Matt; aucune clé ou configuration touchée. Android build 1.0.0(4): run #62, APK test et AAB non signé; quatre secrets QMAPS_UPLOAD_* manquants, clé originale du propriétaire requise; ne pas générer une nouvelle identité. Ne pas créer le compte de révision Play, ne pas accepter IARC. Prochaine séquence: (1) migrer les sections Classic restantes dans des lots distincts: horaires, horaires spéciaux, histoire, commodités (préserver qmaps_directory_import), attributs; (2) inventorier et remplacer chaque Auth/PostgREST/Storage/Functions consumer par API PostgreSQL/stockage propriétaire, tests de session/propriété/isolation/idempotence et parité; (3) garder les anciens services et données intacts jusqu'au transfert complet; (4) accès opérateur Matt: lire registre, backup + restauration sur DB distincte, appliquer seulement migrations manquantes, déployer API approuvée, vérifier SHA/routes/QA; (5) recette Stripe Sandbox isolée seulement après configuration du compte dédié par Matt; (6) signature native avec clé originale, installation physique et soumissions sans gestes Play/IARC réservés. Analyse Yelp déjà versionnée dans docs/competitive-gap-yelp-2026-12-06.md; différenciateurs à livrer: profil marchand complet, Inbox unifiée, analytics leads organiques/payants et attribution ROI, FR/EN et expérience locale canadienne. Projet NON FINALISÉ; aucun courriel TERMINÉ envoyé.

2026-12-09 | ChatGPT — reprise Chat | main → issue #17 / journal Drive | reprise et audit d'état, en cours | Reprise sans repartir de zéro. Main observé à 6756f86ec15f28512e53bbf4561855ec192a62c0. PR #302/#303, #304/#305, #306/#307 fusionnées; sections Classic contact/adresse/catégories livrées, migrations 023–025, 2182 tests web/typecheck/build/16 contrôles de lancement verts selon les reçus de fusion. Web déclaré livré sur trois domaines à b7cf3b34; API toujours épinglée à 8e6ffa9 et accès Coolify réservé au propriétaire. Build Android 1.0.0 (4) : le dernier dossier de readiness cite run natif #62, APK test + AAB release non signé, pas de paquet de production signé; quatre secrets QMAPS_UPLOAD_* manquants, clé propriétaire existante exigée et interdiction de générer une identité de remplacement. Le GitHub PR #211 est sans rapport (pagination du journal d'audit); la « demande de signature #211 » du contexte de relève n'a pas été identifiée dans le dépôt. Ne pas créer le compte de révision Play ni accepter IARC. QA propriétaire/admin, Stripe (webhook 503 provider_not_configured), audit registre/dump de production via Coolify, signature/soumissions et zéro Supabase restent ouverts. Sections Classic restantes: heures, heures spéciales, histoire, commodités (préserver qmaps_directory_import), attributs. Analyse Yelp déjà documentée le 6 décembre; mise à jour externe confirme analytics/leads, messages, réponses d'avis, photos, heures/services, notifications et Ads; priorités de différenciation QMAPS: gestion complète des neuf sections Classic, analytics de leads organiques/payants, inbox centralisée, attribution/ROI, intégration locale canadienne et UX bilingue. Prochaine étape: poursuivre les lots Classic non bloqués, commencer par heures/heures spéciales; vérifier CI du head exact et n'affirmer aucun déploiement API sans preuve. |
2026-12-09 | Claude | taktak/qmaps-classic-categories-20261209 → PR #306 | done | section catégories Classic→indépendante (migr 025, remplacement atomique, overlay vérifié préservé) fusionnée b7cf3b34, web livré, gate 48/48 à 14:14; prouvé pile jetable+CI | reste côté Matt: QA, Stripe réel, signature/boutiques, accès Coolify; sections Classic restantes: horaires, horaires spéciaux, histoire, commodités, attributs

2026-12-09 | Claude | taktak/qmaps-classic-adresse-20261209 → PR #304 | done | section adresse Classic→indépendante (migr 024, règle de repère serveur) fusionnée 2778406a, web livré sur trois domaines, gate 48/48 à 07:33; prouvé en pile jetable+CI | reste côté Matt: QA, Stripe réel, signature/boutiques, accès Coolify; sections Classic restantes: catégories, horaires, horaires spéciaux, histoire, commodités, attributs

2026-12-08 | Claude | taktak/qmaps-finalisation2-20261208 → PR #302 | done | section contact Classic→indépendante (migr 023) fusionnée 2eb71b8c, registre+dump/restore prouvés en pile jetable et CI, runbook opérateur; gate 48/48 à 21:48 | reste côté Matt: QA, Stripe réel, signature/boutiques, accès Coolify

2026-12-08 | Claude | taktak/qmaps-finalisation-20261208 → PR #301 | done | gate 48/48 avant/après, parcours client LIVE prouvé (inscription/écriture 204/403/401), PR #299 fusionnée a587ffa7 et web livré sur trois domaines, CI #299/#300 relancées après startup_failure | reste: lectures propriétaire/admin (coffre QA vide), clés Stripe côté serveur (503 provider_not_configured), natif #300

2026-12-07 | ChatGPT (coordination Taktak) | taktak/qmaps-node-billing-journey-20261207 → PR #299 | PR #299, validation du candidat | API/web 8e6 confirmés en direct, 20 refus privés et pagination sept entrées vérifiés; récupération distante du lot Billing, garde de contrat avant fournisseur, reçus expurgés et matrice Classic conservés | valider les CI du SHA exact puis livrer selon la capacité serveur; ledger/sauvegarde, lectures propriétaire/admin, Stripe réel, parité Classic et distributions restent ouverts; aucun 100 % ni courriel de fin

2026-12-07 | ChatGPT (journeys audit) | taktak/qmaps-node-billing-journey-20261207 → issue #17 | done, CI attendue | garde de contrat Node sur lecture privée, requête et réponse Stripe; ancienne API lisible mais sans commandes, refus avant fournisseur si réplique ancienne | tests ajoutés et contrats HTTP adaptés, non exécutés depuis la perte de l’environnement; revue root puis CI, aucune livraison — signé : ChatGPT @ cloud

2026-12-07 | ChatGPT (journeys audit) | taktak/qmaps-node-billing-journey-20261207 → issue #17 | done, revue avant publication | facturation dans l’espace indépendant et retours Node explicites, réservations versionnées sans reprise Classic modifiée; 326 tests ciblés, typecheck et build locaux réussis, revue statique serveur sans défaut relevé | revue root puis CI HTTP/PostgreSQL; livraison et recette Stripe authentique encore séparées, aucun fournisseur réel ni activation — signé : ChatGPT @ cloud

2026-12-07 | ChatGPT (native archive) | taktak/qmaps-ios-archive-export-20261207 → PR #300 | brouillon, validation CI absente | contrôle d’archive iOS non signée et export IPA manuel préparés; tests de préflight sans certificat ajoutés; run natif #62 documenté; revue statique sans défaut bloquant | obtenir une exécution CI avant fusion; aucun test ajouté, archive nouvelle, export signé, nouvelle identité, profil ou envoi boutique exécuté

2026-12-06 | ChatGPT (relève finale) | taktak/qmaps-final-live-receipts-20261206 → issue #17 | done, reçus consolidés | #295/#296/#297 fusionnées; web 107485a1 vérifié sur trois domaines à 19:29 UTC, API 90e04de inchangée; navigation légale publique vérifiée; quatre CI backend réussies sur d4c582c5 | conserver les preuves finales dans le journal QMAPS; accès API puis migrations 021/022, parité Classic, recette Stripe authentique et boutiques encore ouverts

2026-12-06 | ChatGPT (journeys audit) | taktak/qmaps-conversation-session-20261206 → PR #296 | done, fusionnée et publiée | réponse tardive de l’ancien compte reproduite puis ignorée; 26 tests ciblés et trois CI exactes réussis; web d94b357 servi sur les trois domaines à 19:02 UTC et module chargé dans le navigateur à 19:04 | course entre comptes prouvée en tests isolés, seules les entrées anonymes vérifiées dans le navigateur de production

2026-12-06 | ChatGPT (port Stripe) | taktak/qmaps-native-stripe-20261206 → PR #297 | done, fusionnée en 107485a1 | quatre CI exactes vertes sur d4c582c5; vrai HTTP/QMAPS/PostgreSQL, SQL, upgrade/rollback et Edge Deno vérifiés après correction des deux lanceurs de test; signatures réelles avec transport fournisseur simulé | livrer séparément l’API et les migrations 021/022 après accès et sauvegarde restaurée; bascule des écrans/retours Classic et recette Stripe authentique encore ouvertes

2026-12-06 | ChatGPT (coordination Taktak) | taktak/qmaps-finalisation-20261206 → issue #17 | done | reçus LIVE client indépendant (8 sessions révoquées), Classic (2 logouts locaux, fiche privée isolée) et navigation publique consignés sans mutation métier; 4×404 abonnement et 3×503 Stripe confirmés | livrer API 021 après accès opérateur et sauvegarde/restauration; recette Stripe en préproduction isolée, signature et boutiques encore non acceptées

2026-12-06 | Taktak | main → docs/competitive-gap-yelp-2026-12-06.md | audit concurrentiel livré; finalisation LIVE bloquée | PR #292/#293/#294 fusionnées; main f0ccc866; migration API 021 préparée mais non déployée, dernier reçu live 44/48 avec 4×404 abonnement; Coolify et Stripe non authentifiés; Yelp comparé et QMAPS Insights/Lead Assist spécifié sans prétendre au code livré | reprendre depuis la ressource Coolify existante avec session autorisée, backup/restore sans purge, déployer API 021, vérifier lecture propriétaire; traiter Stripe et migration complète zéro Supabase; fournir clé de signature propriétaire et soumissions boutiques
2026-12-05 | Taktak | taktak/qmaps-production-reprise-20261205 → issue #17 | blocked: connexion Coolify, session QA et réauthentification Stripe | PR #293 fusionnée en 47ab9a46 et Web vérifié sur trois domaines; contrôle LIVE 44/48, quatre 404 abonnement sur API 90e04de; reçus et plan de déploiement 021 consignés | accéder aux comptes existants, sauvegarder/restaurer avant déploiement API, puis vérifier routes et lectures propriétaire LIVE sans achat ni envoi externe

2026-12-05 | Codex | codex/qmaps-billing-rollout-check → ticket #17 | 81 tests ciblés réussis | détecter la route d’abonnement manquante sur les quatre hôtes et permettre la relecture par le commerçant | revérifier la route après livraison de l’API et de sa migration 021

2026-12-05 | ChatGPT | codex/qmaps-owned-subscription-view-20261205 → PR #291 | PR #291, CI en cours | afficher l'abonnement en lecture seule depuis l'API indépendante, uniquement sur la fiche du propriétaire, sans requête Stripe; tests de session, propriété et confidentialité écrits | vérifier le SHA et les trois suites, fusionner seulement si vert, puis contrôler séparément la version API réellement servie
2026-12-05 | ChatGPT | codex/qmaps-yelp-parity-handoff-20261205 → PR #290 | PR #290; documentation livrée, CI en cours | matrice Yelp/QMAPS de 15 écrans reprise sur main #289, checklist Android et bloqueurs zéro Supabase actualisés | vérifier CI du head exact, fusionner si verte puis clore #288 en doublon; aucune écriture ni paiement de production
2026-12-06 | Codex | codex/android-catalogue-reset-diagnostics → PR #292 | PR #292, émulateur Android réussi | vérifier le nouveau catalogue après effacement de la ville et journaliser la reprise | vérifier les quatre suites puis contrôler la signature sur main
2026-12-06 | Codex | codex/qmaps-native-billing-read | 20 lectures HTTP + suite SQL en recette locale | lire le plan et le statut d’abonnement dans l’API indépendante sans identifiants fournisseur | contrôler la CI; migration et déploiement API séparés du web; aucune bascule Classic ou Stripe

2026-12-06 | Codex | codex/qmaps-android-search-readiness | done, contrôles statiques et Kotlin isolé réussis | attendre les commandes du catalogue Android avant un seul clic de recherche | garder les critères existants et vérifier la recette sur l’émulateur CI sans signature

2026-12-05 | ChatGPT | codex/qmaps-amazon-signed-apk-20261205-v2 → PR #285 | PR #285, CI pending | corriger le rejet Amazon lié à l'APK debug, vérifier le run natif #49 et documenter l'écart zéro Supabase | valider la CI native; après fusion, fournir la clé de téléversement via le coffre GitHub, obtenir les paquets signés et poursuivre la migration Auth/Storage/Edge vers l'API QMAPS
2026-12-05 | Codex | codex/qmaps-approved-claim-readonly → ticket #17 | 68 contrôles ciblés réussis | relire les décisions déjà approuvées côté administrateur et commerçant | valider le reçu privé de production avec le compte habilité et sa référence existante

2026-12-05 | Codex | codex/qmaps-verify-store-bundle → PR #281 | PR #281 | vérifier le format AAB et le certificat QMAPS avant diffusion Android | contrôler la CI puis signer le candidat courant avec la clé du titulaire

2026-12-05 | Codex | codex/qmaps-directory-filter-trades → ticket #17 | défaut reproduit en production, 35 tests ciblés réussis | partager les synonymes de métiers entre les filtres et la recherche publique | vérifier après livraison le parcours de sélection à Orléans

2026-12-05 | Codex | codex/qmaps-current-scope-after-277 | done, reçus Menu et contrôles documentaires vérifiés | réserver les écritures de recette à la pile jetable et Stripe Sandbox à la préproduction isolée | conserver les preuves #277 et signaler les contrôles bloqués sans intervention sur la production

2026-12-05 | Codex | codex/qmaps-merchant-post-retry-session | done, 193 tests ciblés en recette | préserver la référence d’une actualité si son renvoi est refusé pour la session | valider la CI et vérifier le reçu après confirmation du même compte, sans renvoi automatique

2026-12-05 | Codex | codex/qmaps-owner-profile-receipt-session | done, 166 tests ciblés en recette | conserver le brouillon du même propriétaire après un refus de lecture de reçu | valider la CI sans renvoyer le PUT ni exposer le brouillon à un autre compte

2026-12-05 | ChatGPT | codex/qmaps-production-receipts-20261205 → issue #17; PR #275 fusionnée | blocked: autorisation admin QA et connexion Stripe | API 90e04de livrée, 44 contrôles live; parcours client et marchand Classic, isolation, édition persistante et correctif Menu 1758 vérifiés; sessions QA fermées, reçus conservés | vérifier le rôle avec un compte QA existant en lecture seule sur production, tester les écritures et le nettoyage sur pile jetable, et obtenir les reçus Stripe dans le Sandbox de préproduction isolée

2026-12-05 | Codex | codex/qmaps-classic-clear-history | done, neuf contrôles ciblés réussis | remplacer la promesse d’effacement inopérante dans les paramètres Classic | conserver la route et vérifier les liens sans suppression ni changement de politique

2026-12-05 | Codex | codex/qmaps-admin-claim-receipt-session | done, 156 tests ciblés en recette | garder le verrou de décision si le reçu est interrompu par un changement de session | valider la CI et relire seulement le reçu après confirmation du même administrateur

2026-12-05 | Codex | codex/qmaps-autocomplete-category-stacking | done, Chromium rouge puis vert et 53 tests ciblés réussis | rendre le clic sur les suggestions du héros prioritaire sur les raccourcis de catégories | vérifier le clic normal après publication du web

2026-12-05 | Codex | codex/qmaps-trade-search-suggestions → ticket #17 | 31 contrôles ciblés réussis | faire reconnaître les mêmes métiers par les suggestions du site et l’API de recherche | vérifier la recherche publique à Orléans après livraison

2026-12-05 | Codex | codex/qmaps-merchant-waitlist-session-receipt | done, droits comparés aux appels Edge | préciser les droits d’une clé restreinte avant la première réservation Checkout | appliquer uniquement dans le Sandbox de préproduction autorisé

2026-12-05 | Codex | codex/qmaps-merchant-waitlist-session-receipt | done, 49 tests ciblés de recette | distinguer le refus de session du réglage marchand d’une réponse perdue | valider la CI, sans relecture après refus ni écriture de recette en production

2026-12-05 | Codex | codex/qmaps-live-receipts-dec05 → ticket #17 | correctif et vérification de production | 44 contrôles publics réussis sur l’API 1644bc35, fiche PUB Victoria ouverte depuis les résultats; recherche des entreprises classées en plomberie et électricité via les routes web et natives | confirmer la livraison du correctif par SHA et par recherche réelle; rôles connectés et Stripe Live à vérifier

2026-12-05 | Codex | codex/qmaps-claim-console-session-read | done, 152 tests ciblés en recette | revérifier le compte avant de relire la file admin de revendications, sans perdre les autres panneaux du même compte | valider la CI puis distinguer recette simulée et production

2026-12-05 | Codex | codex/qmaps-first-72h-guide | done, 16 contrôles de lancement et liens vérifiés | aligner la surveillance des 72 premières heures sur la production en lecture seule et la recette Stripe isolée | vérifier les liens et les consignes de garde sans intervention sur le site

2026-12-05 | ChatGPT | main | read-only verification workflow authored, CI pending | Add manual GitHub-hosted external live API/proxy and QA-roles evidence gate; track P0 production receipts in issue #266 | CI then authorize Coolify API deployment and Stripe Sandbox provider verification
2026-12-05 | ChatGPT | main | source update, live rollout blocked | Add direct API and third hostname to claim/manage anonymous smoke gate, regression for old API 404, exact SHA before/after retained | Confirm CI, deploy authorized Coolify resource after backup, verify claims, roles and Stripe Sandbox
2026-12-05 | ChatGPT | codex/qmaps-live-verification-20261205 → PR #265 | PR #265; production bloquée par authentification Coolify/Stripe | préparer Stripe Sandbox limité à une fiche privée; inscription, connexion, isolation et favori persistant vérifiés par HTTP en production puis favori et sessions retirés; corriger le rôle de lecture du reçu dans le test SQL sans élargir les droits | passer la CI, fusionner, livrer l’API actuelle, terminer les parcours navigateur/marchand/admin et le vrai webhook; preuves dans docs/qmaps-production-verification-2026-12-05.md

2026-12-05 | Codex | codex/qmaps-native-release-guide | done, 16 contrôles de lancement et liens vérifiés | corriger le guide de mise en boutique qui renvoie à l’ancienne filière web | relier la recette native aux preuves existantes et séparer les gestes du titulaire

2026-12-03 | Codex | codex/qmaps-classic-claim-submit-check | correctif et régressions | relire la demande Classic au clic d’envoi pour éviter le doublon d’un onglet ancien | préserver le brouillon si la lecture échoue et ne rien envoyer lors d’un changement de compte

2026-12-03 | Codex | codex/qmaps-classic-claim-labels | correctif et régression | associer les cinq libellés aux champs de revendication Classic et identifier les deux champs requis | vérifier la version servie sans envoyer de demande

2026-12-02 | Codex | codex/qmaps-stripe-offline-signed-receipt | done, SDK et reçu testés hors ligne sous Deno 2.5.6 | tester le vrai vérificateur de signature Stripe et le reçu du webhook hors ligne | aucune livraison Sandbox ni paiement réel

2026-12-02 | Codex | codex/qmaps-classic-guest-cancel-draft | done, deux régressions testées | garder la réservation Classic quand une demande indépendante est annulée | distinguer les deux résultats sans envoyer une autre demande

2026-12-02 | Codex | codex/qmaps-classic-menu-create | done, reçu et compte vérifiés en recette | éviter les doublons quand le reçu de création du menu se perd | confirmer l’article exact, sans deuxième ajout automatique, avec la même session

2026-12-02 | Codex | codex/qmaps-classic-privacy-truth | done, quatre régressions testées | retirer les commandes de confidentialité sans effet | indiquer les choix indisponibles et garder les liens réels sans changer la politique

2026-12-02 | Codex | codex/qmaps-classic-business-mail-receipt | done, huit cas de messagerie testés | garder le brouillon suivant et lier les requêtes au compte et au fil actifs | relire seulement l’envoi exact du même auteur avant un autre envoi volontaire

2026-12-02 | Codex | codex/qmaps-classic-amenities-receipt | done, quatre régressions testées | conserver le brouillon des commodités après une réponse incertaine | relire la fiche du propriétaire et ne jamais rejouer la sauvegarde automatiquement

2026-12-02 | Codex | codex/qmaps-claim-history-session | done, panne et retour testés en recette | faire vérifier les droits réels de lecture du profil par les routes de santé | constater la présence des seules colonnes requises avant une livraison API

2026-12-02 | Codex | codex/qmaps-claim-history-session | done, file et reçu testés | distinguer une file admin Classic indisponible d’une file vide | relire la file sans réactiver les actions périmées ni renvoyer la décision

2026-12-02 | Codex | codex/qmaps-claim-history-session | done, refus et comptes isolés testés | relire la session avant l’historique privé ou après un refus de revendication | garder le brouillon du bon compte et ne rejouer aucune demande

2026-12-02 | Codex | codex/qmaps-exact-management-session-read | done, trois régressions testées | relire la session avant de rouvrir le lien de gestion ou de revendication | refuser une fiche hors du catalogue confirmé et ne rejouer aucune écriture

2026-12-02 | Codex | codex/qmaps-verify-browser-signout | done, navigation et relecture testées | séparer le profil Classic par compte et distinguer une panne d’un zéro | confirmer les lectures sans accès à l’API de production

2026-12-02 | Codex | codex/qmaps-verify-browser-signout | done, limites de saisie testées | faire correspondre les longueurs de revendication et de profil aux caractères PostgreSQL | vérifier sur la base de recette les bornes exactes sans les relever

2026-12-02 | Codex | codex/qmaps-verify-browser-signout | done, relecture et isolation testées | relire la session après une réponse de déconnexion incertaine | ne renvoyer aucune déconnexion et retirer les données privées pendant la relecture

2026-12-02 | Codex | codex/qmaps-merchant-role-readiness | done, lectures et garde testées | attendre la lecture confirmée du rôle marchand | vérifier que le compte autorisé ouvre son tableau sans rétablissement automatique

2026-12-02 | Codex | codex/qmaps-account-receipt-timeout | done, relecture et changement de compte testés | distinguer les échecs de lecture du menu marchand et préserver le bon commerce | vérifier les deux domaines sans API de production

2026-12-02 | Codex | codex/qmaps-account-receipt-timeout | done, prérequis santé testé en simulation | exiger l’opération de profil compatible sur les deux alias | confirmer le refus et la restauration sur PostgreSQL jetable

2026-12-02 | Codex | codex/qmaps-account-receipt-timeout | done, les deux reçus testés | conserver la reprise après inscription ou récupération avec réponse expirée | vérifier le reçu et empêcher un nouvel envoi involontaire

2026-12-02 | Codex | codex/qmaps-claim-decision-missing-receipt | done, refus et relecture testés | conserver la décision incertaine si le reçu n’est pas disponible | relire sans renvoyer la décision

2026-12-02 | Codex | codex/qmaps-waitlist-next-request | done, filtres et relecture testés | séparer les avis introuvables d’une panne et garder le filtre actif | aucun changement d’avis en recette servie

2026-12-02 | Codex | codex/qmaps-waitlist-next-request | done, états terminaux et reprise testés | rouvrir le formulaire seulement après un état terminal confirmé | une nouvelle demande exige sa propre soumission

2026-12-02 | Codex | codex/qmaps-owned-profile-preserve-name | done, lecture client testée | suivre le reçu privé de liste d’attente | vérifier le web sans demande réelle

2026-12-02 | Codex | codex/qmaps-owned-profile-preserve-name | done, reçu de refus vérifié | séparer file Classic indisponible et vide, relire le dossier exact | ne rejouer aucune décision

2026-12-02 | Codex | codex/qmaps-owned-profile-preserve-name | done, champs et reprise testés | modifier uniquement une description sans renommer la fiche héritée | prouver la migration et le retour arrière en recette

2026-12-02 | Codex | codex/qmaps-classic-editor-closure-notes | done, champs et reçus testés | n’écrire que les champs modifiés et confirmer les notes exactes | vérifier sur les deux domaines sans données de test réelles

2026-12-02 | Codex | codex/qmaps-upgrade-claim-transfer | done, parcours ajouté à la recette | suivre attribution et gestion jusque dans le retour arrière | uniquement sur le volume PostgreSQL isolé de CI

2026-12-02 | Codex | codex/qmaps-public-description-waitlist | done, parcours client vérifiés | afficher le vrai texte marchand et séparer préparation et envoi en liste d’attente | vérifier les deux domaines sans écriture en production

2026-12-02 | Codex | codex/qmaps-ownership-session-recovery | done, changement de compte testé | retrouver le brouillon et lier la galerie au vrai compte | aucune reconnexion ou commande réelle, vérifier le candidat isolé

2026-12-02 | Codex | codex/qmaps-classic-closure-status-receipt | done, reçu et relecture testés | vérifier une décision Classic avant de l’inscrire au journal | garder la note et ne rejouer aucune écriture

2026-12-02 | Codex | codex/qmaps-merchant-queue-specialties | done, reçus et reprises testés | relire chaque demande et exiger le reçu des spécialités | aucune décision ni modification de fiche en production

2026-12-02 | Codex | codex/qmaps-publication-terms-account-binding | done, comptes isolés en recette | vérifier le compte avant lecture et confirmation des conditions | ne consentir pour aucun compte réel, vérifier le candidat PostgreSQL

2026-12-02 | Codex | codex/qmaps-stripe-sandbox-isolation | done, garde testée en simulation | exclure les hôtes de production et le mauvais mode Stripe | le vrai Checkout et le webhook exigent le Sandbox confirmé

2026-12-02 | Codex | codex/qmaps-client-quote-retry | done, reprise et formulaire testés | écarter la réponse tardive de l’ancien compte et valider les bornes du devis | vérifier les deux parcours sans écriture en production

2026-12-02 | Codex | codex/qmaps-exact-claim-and-upgrade | done, refus et édition en recette | refuser une fiche reçue hors du lien de revendication | vérifier l’écriture gardée et sa persistance sur le volume CI uniquement

2026-12-02 | Codex | codex/qmaps-checkout-price-ambiguity | done, simulation seulement | refuser les identifiants Price ambigus avant réservation | le vrai Checkout et webhook restent à vérifier en préproduction isolée

2026-12-02 | Codex | codex/qmaps-publication-history-return | done, 30 tests ciblés | relire la publication exacte et retourner à l’historique du compte actif | vérifier sur les deux domaines sans écriture de production

2026-12-02 | Codex | codex/qmaps-claim-api-required-functions | done, refus et reprise testés | vérifier les fonctions du schéma et le reçu exact d’une revendication | aucune migration ou écriture de test en production

2026-12-02 | Codex | codex/qmaps-stripe-subscription-pause-events | done, webhook simulé testé | relire l’état courant sur pause et reprise | garder le reçu existant sans appeler Stripe

2026-12-02 | Codex | codex/qmaps-transfer-highlights | done, transfert et fiche testés | relire une décision et éditer les vrais points forts | pas de renvoi de décision ni d’écriture de recette en production

2026-12-02 | Codex | codex/qmaps-claim-upgrade-evidence | done, file et même volume testés | exiger la file de revendications et les vraies lectures après migration | aucune session ou écriture de recette en production

2026-12-02 | Codex | codex/qmaps-billing-portal-owner-ui | done, transfert et relecture testés | garder les commandes Stripe pour le bon titulaire | ne pas confirmer un Checkout sans rapprochement ni appeler Stripe

2026-12-02 | Codex | codex/qmaps-claim-reconnect-special-hours | done, connexion et date testées | reprendre la même revendication et éditer la bonne exception | ne pas renvoyer la demande ni modifier l’horaire hebdomadaire

2026-12-02 | Codex | codex/qmaps-atomic-migration-receipts | done, reprise vérifiée en recette | rendre le schéma et son reçu atomiques | ne pas réécrire les SQL historiques ni migrer en production

2026-12-02 | Codex | codex/qmaps-stripe-sdk-alignment | done, tests et contrôle Deno | aligner les types avec l’API Stripe déjà configurée | aucun changement de requête ni paiement réel

2026-12-02 | Codex | codex/qmaps-client-merchant-context | done, deux parcours simulés | revérifier le bon compte et sélectionner la nouvelle fiche après reçu | conserver le statut non revendiqué et les lectures sans écriture

2026-12-02 | Codex | codex/qmaps-api-image-input-receipt | done, reçu en recette Docker | comparer les fichiers de l’API et du migrateur au candidat Git | ne pas confondre empreinte de recette et image de production

2026-12-02 | Codex | codex/qmaps-admin-readback-recovery | done, relectures et reçus testés | garder une décision ouverte et relire le dossier Classic exact | ni renvoi automatique ni modification des droits

2026-12-02 | Codex | codex/qmaps-direct-api-readiness | done, échec direct et suite vérifiés | exiger la santé PostgreSQL directe avec le SHA exact | garder les lectures anonymes et le mode sans SHA

2026-12-02 | Codex | codex/qmaps-claim-signup-confirmation | done, reçu sans session et reprise testés | indiquer comment reprendre la fiche dans l’onglet d’origine | conserver la redirection et ne pas soumettre de demande

2026-12-02 | Codex | codex/qmaps-chromium-blank-page | done, simulateur et Chromium local vérifiés | rouvrir la recette CI si l’onglet initial manque | conserver les contrôles existants et les requêtes locales

2026-12-02 | Codex | codex/qmaps-classic-claim-login-return | done, reprise et authentification testées | garder la fiche Classic pendant la connexion de revendication | ne pas recueillir la saisie avant connexion ni soumettre automatiquement

2026-12-02 | Codex | codex/qmaps-client-read-shapes | done, réponses de lecture testées | refuser les favoris et préférences client incompatibles | accepter les listes vides et clore toutes les sessions

2026-12-02 | Codex | codex/qmaps-sandbox-receipt-subscription | done, lecture de preuve testée | exiger l’abonnement du même événement Sandbox | ne pas confondre un forfait ancien avec le nouveau Checkout

2026-12-02 | Codex | codex/qmaps-merchant-service-selection | done, lectures et actions isolées | empêcher une réponse tardive d’afficher les réglages d’une autre fiche | garder les suppressions sous le même commerce

2026-12-02 | Codex | codex/qmaps-hidden-claim-followup-retry | done, suivi et clic client testés | relire le dossier exact et enregistrer la vraie consultation | pas de renvoi de demande ni d’attribution à un autre compte

2026-12-02 | Codex | codex/qmaps-stable-api-evidence | done, faux succès reproduits puis rejetés | encadrer les contrôles par le SHA exact et exiger le JSON attendu | aucun nouveau droit ou écritures de recette en production

2026-12-02 | Codex | codex/qmaps-billing-portal-provider | done, refus et compatibilité testés | distinguer les forfaits manuels et références Stripe | aucun appel fournisseur en recette simulée

2026-12-02 | Codex | codex/qmaps-classic-admin-role-retry | done, contrôle et reprise testés | garder le journal fermé si les rôles sont inconnus | relire le même compte sans changer ses droits

2026-12-02 | Codex | codex/qmaps-dashboard-structured-hours | done, heures et historique testés | synchroniser le résumé des plages et garder 25 consultations visibles | préserver heures spéciales et comptes isolés

2026-12-02 | Codex | codex/qmaps-claim-pending-attempt | done, reçus et contrôle média testés | préserver le brouillon avec un état générique et préparer la preuve photo liée à la release | distinguer CI et cible réelle

2026-12-02 | Codex | codex/qmaps-admin-audit-pagination | done, pagination de lecture testée | éviter la coupure silencieuse du journal à 200 entrées | garder les filtres sans écrire ni changer les droits

2026-12-02 | Codex | codex/qmaps-owner-reply-reconcile | done, réponse et consultation isolées | relire le bon avis et garder l’identité à l’ouverture de la fiche | vérifier le refus du mauvais compte en recette

2026-12-02 | Codex | codex/qmaps-claim-route-recovery | done, reprise en mémoire et contrôle des routes testés | garder les références exactes et refuser une preuve partielle de livraison | séparer recette isolée et production

2026-12-02 | Codex | codex/qmaps-stripe-invoice-paid | done, facture et rediffusion simulées | conserver le reçu du type attendu sans changer l’abonnement | distinguer le test simulé de Stripe Sandbox

2026-12-02 | Codex | codex/qmaps-checkout-metered-price | done, simulation Stripe verte | refuser le prix à l’usage avant la réservation du Checkout à quantité fixe | garder le Sandbox et la livraison de fonction distincts

2026-12-02 | Codex | codex/qmaps-dismiss-focus-refresh | done, régression deux onglets vérifiée en recette | attendre les préférences courantes avant de réafficher les recommandations du même compte | vérifier que le retrait reste masqué au retour

2026-12-02 | Codex | codex/qmaps-storefront-action-reconcile | done, relecture exacte et refus testés | confirmer la mise à jour du bouton sans rejouer un PATCH | conserver le brouillon en attendant le résultat

2026-12-02 | Codex | codex/qmaps-claim-history-readiness | done, suivi privé et schéma testé | retrouver ses dossiers masqués sans divulgation et vérifier les dépendances de l’image | protéger le web si l’API ne déclare pas la route

2026-12-02 | Codex | codex/qmaps-claim-nominal-receipt | done, états nominaux et reçus testés | confirmer uniquement la décision de l’auteur exact | conserver le statut non vérifié pour les anciennes images

2026-12-02 | Codex | codex/qmaps-claim-terminal-replay | done, reprises ambiguës et nouveaux envois testés | séparer la reprise d’une revendication refusée et le nouvel envoi | vérifier les références et conserver la saisie

2026-12-02 | Codex | codex/qmaps-sponsored-draft-selection | done, brouillons par fiche testés | éviter le transfert de texte de ville et de budget | restaurer le brouillon non envoyé de chaque entreprise

2026-12-02 | Codex | codex/qmaps-listing-report-recovery | done, relecture et refus testés | retrouver l’état de la file de modération après un reçu perdu | ne pas rejouer et garder le compte exact

2026-12-02 | Codex | codex/qmaps-waitlist-decision-state | done, résultat exact et droits testés | lire l’état d’une demande de file sortie du catalogue actif | ne pas rejouer la décision ni attribuer son résultat

2026-12-02 | Codex | codex/qmaps-checkout-attempt-reservation | done, contention et reprise isolées testées | réserver une première session Stripe à paramètres immuables | laisser toute issue inconnue en attente et distinguer Sandbox

2026-12-02 | Codex | codex/qmaps-checkout-owner-scope | done, réponses différées testées | annuler le suivi de l’ancien Checkout après changement de compte ou fiche | préserver la nouvelle tentative explicite sans lancer de paiement

2026-12-02 | Codex | codex/qmaps-place-creation-receipt | done, reprise, compatibilité et fermeture testées | retrouver un reçu privé de création | ne pas rejouer une tentative ancienne ambiguë

2026-12-02 | Codex | codex/qmaps-client-review-account | done, isolation des avis testée | associer lecture, édition et retrait d’un avis au compte affiché | préserver brouillon et avis lors d’un changement de session

2026-12-02 | Codex | codex/qmaps-storefront-action-target | done, cible marchande et accès direct testés | garder la fiche exacte depuis Gérer le bouton | refuser une cible disparue ou d’un autre compte

2026-12-02 | Codex | codex/qmaps-closure-client-account | done, isolation et compatibilité testées | lier le formulaire de fermeture au compte client affiché | verrouiller sans rejouer après changement de session

2026-12-02 | Codex | codex/qmaps-owner-profile-description | done, migration et reçus isolés testés | conserver la description héritée inchangée lors du renommage | garder le contrôle du propriétaire et du conflit de révision

2026-12-02 | Codex | codex/qmaps-merchant-address-editor | done, déplacement et adresse équivalente testés | partager l’éditeur d’adresse marchand entre tableau et Vitrine | préserver le brouillon général et ne pas conserver une épingle périmée

2026-12-02 | Codex | codex/qmaps-go-no-go-diagnostics | done, tests rouges et verts reproduits | identifier la suite Vitest en échec dans Go/No-Go | garder le blocage et ne pas publier les sorties brutes

2026-12-02 | Codex | codex/qmaps-stripe-terminal-snapshot | done, recette PostgreSQL et fonctions simulées | protéger un abonnement terminé d’un ancien instantané Stripe | garder le reçu et préserver la reprise de pause

2026-12-02 | Codex | codex/qmaps-closure-admin-account | done, refus et reçu testés | lier la file de fermetures au compte administrateur | ne pas rejouer une décision après changement de session

2026-12-02 | Codex | codex/qmaps-directory-focus-account | done, changements de session testés | vérifier le compte au retour sur les recommandations | ne pas recharger les préférences d’un compte précédent

2026-12-02 | Codex | codex/qmaps-merchant-edit-selection | done, compte et fiche isolés dans l’éditeur | empêcher les coordonnées d’une fiche de partir sur une autre | préserver la saisie quand un enregistrement antérieur revient

2026-12-02 | Codex | codex/qmaps-incomplete-plan-comparison | done, parcours et contrôles Checkout simulés | rouvrir le comparateur depuis un abonnement incomplet | ne pas relancer Checkout ni présumer l’expiration

2026-12-02 | Codex | codex/qmaps-category-replacement-recovery | done, remplacement et échecs testés | ne retirer une catégorie qu’après confirmation de sa remplaçante | relire la fiche et conserver la sélection sans rejouer les écritures

2026-12-02 | Codex | codex/qmaps-report-origin | done, migration et recette UI/HTTP vérifiées | garder la fiche d’origine d’un signalement d’éditeur | donner à la modération un lien exact sans changer les droits

2026-12-02 | Codex | codex/qmaps-payment-methods-portal | done, action et verrou uniques testés | ouvrir les méthodes de paiement depuis Facturation | confirmer le contexte du marchand sans appeler Stripe en recette

2026-12-02 | Codex | codex/qmaps-console-photo-decision-recovery | done, recette UI et HTTP isolée vérifiées | relire les signalements après une décision indisponible ou incertaine | garder le compte exact et ne pas rejouer la décision

2026-12-02 | Codex | codex/qmaps-managed-listing-navigation | done, navigation et reçu tardif testés | quitter le lien exact avant de changer de fiche gérée | conserver les reçus rattachés au compte et à la fiche

2026-12-02 | Codex | codex/qmaps-billing-manage-link | done, destinations et régression testées | ouvrir la facturation depuis le tableau de bord marchand payant | préserver la destination du gratuit sans appeler Stripe

2026-12-02 | Codex | codex/qmaps-gallery-publication-receipt | done, reçu et tests ajoutés | ne pas confirmer une photo sans reçu de publication | conserver le fichier et relire la galerie sans rejouer l’envoi

2026-12-02 | Codex | codex/qmaps-claim-approval-availability | done, recette HTTP PostgreSQL et contrôles web ajoutés | traiter les revendications dont la fiche n’est plus admissible | garder l’historique privé, bloquer l’approbation indisponible et préserver le refus explicite

2026-12-02 | Codex | codex/qmaps-checkout-reconnect-intent | done, destination et test de reprise ajoutés | revenir aux forfaits après un refus de Checkout | préserver la destination sans relancer Checkout

2026-12-02 | Codex | codex/qmaps-claim-status-entry | done, suivi privé et tests ajoutés | retrouver la décision depuis une fiche déjà attribuée | lire la demande du compte courant sans nouvelle écriture

2026-12-02 | Codex | codex/qmaps-mobile-claim-handoff | done, lien natif et tests ciblés ajoutés | ouvrir la revendication depuis une fiche native admissible | utiliser la fiche exacte et le navigateur externe sans transférer la session

2026-12-02 | Codex | codex/qmaps-claim-current-management | done, accès courant et historique séparés en recette | vérifier le droit actuel de gérer une ancienne revendication approuvée | conserver l’historique sans proposer un accès qui n’existe plus

2026-12-02 | Codex | codex/qmaps-claim-submission-key | done, référence de soumission et recette de retransmission ajoutées | distinguer une retransmission réseau d’une nouvelle revendication volontaire | retrouver le résultat de la demande d’origine même après une décision admin

2026-12-02 | Codex | codex/qmaps-claim-submission-timeout | done, relecture après délai et recette ajoutées | distinguer le délai dépassé d’un refus de revendication | relire l’état du même demandeur sans rejouer la soumission et garder le profil confirmé en attendant le cache

2026-12-02 | Codex | codex/qmaps-claim-decision-receipt | done, reçu administratif privé et recette ajoutés | vérifier le résultat exact d’une décision de revendication dont le reçu se perd | vérifier le même administrateur et la même fiche sans rejouer la décision

2026-12-02 | Codex | codex/qmaps-release-upgrade-rollback | done, recette de migration et retour arrière ajoutée | répéter la mise à niveau depuis la révision API servie et le retour à cette image | vérifier le schéma, le catalogue et l’isolation des préférences sur la même base jetable

2026-12-02 | Codex | codex/qmaps-profile-save-reconcile | done, relecture de l’enregistrement et recette ajoutées | confirmer une modification de fiche même si le reçu est perdu | relire la même fiche et conserver le brouillon sans rejouer le PUT

2026-12-01 | Codex | codex/qmaps-claim-terminal | done, résultat terminal et recette de concurrence ajoutés | mettre fin aux demandes concurrentes quand une autre revendication est approuvée | conserver l’historique et distinguer l’attribution d’un refus manuel

2026-12-01 | Codex | codex/qmaps-merchant-waitlist-switch | done, commande et recette ajoutées | permettre au commerçant d’ouvrir ou fermer la liste d’attente de sa fiche | préserver les réservations et confirmer l’état par relecture

2026-12-01 | Codex | codex/qmaps-merchant-post-reconcile | done, preuve HTTP et reprise web ajoutées | éviter de republier après la perte du reçu d’une actualité | faire correspondre la demande exacte et garder une reprise en lecture seule avec l’ancienne API

2026-12-01 | Codex | codex/qmaps-verified-claim-decision-read | done, reprise de lecture et recette ajoutées | relire la file admin après perte du reçu d’attribution | vérifier le vrai changement PostgreSQL sans rejouer la décision

2026-12-01 | Codex | codex/qmaps-launch-client-readonly | done, lecture scindée et tests | rendre la vérification production des clients strictement en lecture seule | garder les écritures de recette sur la pile PostgreSQL jetable

2026-12-01 | Codex | codex/qmaps-launch-profile-revision | done, correctif et scénarios de recette | empêcher deux onglets marchands d’écraser la même fiche | confirmer le conflit et conserver le brouillon dans le vrai parcours de gestion

2026-12-01 | Codex | codex/qmaps-launch-dismiss-confirm | done, reprise de lecture testée | relancer les conditions de publication après une panne temporaire | ne jamais réémettre le consentement et préserver les refus

2026-12-01 | Codex | codex/qmaps-launch-dismiss-confirm | done, écritures et comptes vérifiés en recette | confirmer le retrait des recommandations dans le compte courant | relire les préférences sans réémettre l’écriture

2026-12-01 | Codex | codex/qmaps-menu-mutation-order | done, ordre des écritures et reçu perdu testés | garder un article masqué pendant son édition | bloquer les écritures concurrentes et relire le menu du même commerce

2026-12-01 | Codex | codex/qmaps-launch-sponsored-status | done, cas d’éligibilité et recette annonce | confirmer l’éligibilité et le reçu des décisions d’annonces Classic | empêcher le faux succès et vérifier la diffusion en recette PostgreSQL

2026-12-01 | Codex | codex/qmaps-launch-restore-drill | done, exercice isolé ajouté à la CI | vérifier la fidélité de la sauvegarde avec les parcours QMAPS | comparer les données et les droits restaurés et détecter une archive valide mais incomplète

2026-12-01 | Codex | codex/qmaps-launch-browser-publication | done, préparation des exécuteurs CI corrigée | installer Chrome et isoler le port du récepteur courriel de recette | confirmer les deux parcours sur une CI fraîche sans désactiver de test

2026-12-01 | Codex | codex/qmaps-launch-browser-publication | done, garde Chromium branchée sur PostgreSQL jetable | rejouer la première publication après la revendication d’un commerce | vérifier les conditions, le reçu et la lecture du même contenu en invité

2026-12-01 | Codex | codex/qmaps-launch-classic-claim-receipt | done, couverture positive et échecs de recette | confirmer l’attribution ou le transfert après une décision de revendication classique | distinguer la décision du suivi et vérifier la fiche actuelle

2026-12-01 | Codex | codex/qmaps-launch-menu-read | done, inscription et récupération avec réponses de recette | garder le reçu privé jusqu’à son acquittement | confirmer que les raccourcis reviennent après acquittement ou refus

2026-12-01 | Codex | codex/qmaps-launch-menu-read | done, 503 et vrai vide reproduits | distinguer menu marchand inaccessible et menu vide | relire le même commerce sans rejouer d’écriture

2026-12-01 | Codex | codex/qmaps-launch-share-links | done, copie et retour invité testés | remplacer le faux QR de profil par le partage du lien public QMAPS | vérifier l’accueil encodé et la révision sur les deux domaines sans compte réel

2026-12-01 | Codex | codex/qmaps-launch-role-browser | done, recette Chromium locale et contrôle PostgreSQL ajouté | vérifier dans Chromium la revendication sur une pile PostgreSQL jetable | soumettre, approuver et relire le changement sans compte ni trafic de production

2026-12-01 | Codex | codex/qmaps-launch-storefront-and-filters | done, recette marchande avec deux fiches | ouvrir depuis la Vitrine le vrai éditeur de logo du commerce affiché | garder les autres médias et éviter toute écriture à l’ouverture

2026-12-01 | Codex | codex/qmaps-launch-storefront-and-filters | done, recette admin avec retours tardifs | isoler les changements de filtre dans les annonces admin | une réponse tardive ne remplace pas la file active

2026-12-01 | Codex | codex/qmaps-launch-storefront-and-filters | done, tests de repères classiques | afficher une adresse sans proposer un itinéraire invalide sur les fiches classiques | conserver cartes et itinéraires pour les coordonnées confirmées

2026-12-01 | Codex | codex/qmaps-launch-browser-ci | done, tests ciblés et reprise Chromium | isoler une réponse illisible du bloc Avis sur la fiche publique | relire seulement les avis et garder la fiche visible

2026-12-01 | Codex | codex/qmaps-launch-browser-ci | done, navigateur réel sur build local | rejouer les parcours publics dans Chromium sur le build de la CI | garder la recette locale distincte des vérifications en ligne

2026-12-01 | Codex | codex/qmaps-launch-queue-readiness | done, recette de reçu et changement de compte | confirmer l’enregistrement du favori depuis une fiche publique | rester sur le compte vérifié et relire sans écrire de nouveau si le reçu manque

2026-12-01 | Codex | codex/qmaps-launch-queue-readiness | done, recette facturation en lecture seule | distinguer la lecture d’abonnement d’un plan gratuit dans le tableau marchand | relancer seulement la consultation si nécessaire

2026-12-01 | Codex | codex/qmaps-launch-queue-readiness | done, recette de soumission des annonces | garder l’historique des annonces sur d’anciens emplacements | proposer seulement des emplacements pouvant être diffusés

2026-12-01 | Codex | codex/qmaps-launch-queue-readiness | done, recette ciblée de pagination et changement de filtre | retrouver les signalements plus anciens dans la file admin | reprendre la lecture sans perdre le premier lot ni changer les décisions

2026-12-01 | Codex | codex/qmaps-launch-gallery-workflow | done, tests marchands ciblés | ouvrir le même éditeur de galerie depuis les raccourcis de la Vitrine | garder à part la couverture et la première photo de la galerie

2026-12-01 | Codex | codex/qmaps-launch-gallery-workflow | done, recette admin et navigation | ouvrir la file de revendications classique depuis son compteur admin | garder la file PostgreSQL séparée

2026-12-01 | Codex | codex/qmaps-launch-gallery-workflow | done, tests ciblés et recette Chromium | récupérer une recherche après une catégorie devenue introuvable | proposer de retirer seulement ce filtre et conserver le contexte

2026-12-01 | Codex | codex/qmaps-launch-cover-confirmation | done, tests de régression et recette navigateur | rendre une recherche trop longue corrigible sans échec réseau | garder les filtres et ne lancer la lecture qu’après correction

2026-12-01 | Codex | codex/qmaps-launch-cover-confirmation | done, tests de régression marchands | confirmer la couverture enregistrée et retrouver les avis depuis la Vitrine | garder l’image si le reçu est absent ou différent et ignorer un retour tardif après changement de compte

2026-12-01 | Codex | codex/qmaps-launch-evidence-gates | done, 1 349 tests et recette publique sur les deux domaines | distinguer une API déployée d’une API prête pour les revendications et compter les blocs de lancement | refaire le contrôle anonyme et la recette connectée après mise à niveau de l’API

2026-12-01 | Codex | codex/qmaps-launch-directory-return | done, tests de recette ciblés | retourner à la ville ou à la catégorie après avoir ouvert une fiche | garder les seules destinations locales de l’annuaire et le lien canonique de la fiche

2026-12-01 | Codex | codex/qmaps-launch-directory-return | done, tests de recette ciblés | confirmer la visibilité de la catégorie avant de journaliser une décision admin | relire la liste après un reçu absent ou différent, sans rejouer l’action

2026-12-01 | Codex | codex/qmaps-launch-directory-return | done, tests de recette ciblés | retrouver des demandes locales au-delà du premier lot marchand | charger la suite en lecture seule et préserver les résultats confirmés si elle échoue

2026-12-01 | Codex | codex/qmaps-launch-directory-return | done, tests de recette ciblés | retrouver les reçus de facturation au-delà des dix premiers événements | reprendre le même curseur lié au commerce sans relire le plan ni relancer Checkout

2026-12-01 | Codex | codex/qmaps-launch-search-sort | done, tests de recette ciblés | retrouver le tri de recherche choisi après une fiche ou une recherche affinée | garder les tris publics et ne pas mettre la distance, la position ou le curseur dans le lien

2026-12-01 | Codex | codex/qmaps-launch-search-sort | done, tests de recette ciblés | confirmer le retrait de la vignette exacte dans la galerie d’administration | garder l’onglet et ne pas retirer de vignette sur un reçu absent ou différent

2026-12-01 | Codex | codex/qmaps-launch-search-sort | done, tests de recette ciblés | afficher les horaires publiés dans le fuseau Québec déjà utilisé par l’API | comparer hiver, été et férié après minuit UTC sans changer d’horaire marchand

2026-12-01 | Codex | codex/qmaps-launch-search-sort | done, tests de recette ciblés | retrouver l’écran de vérification au retour de Checkout après reconnexion | garder uniquement l’intention fixe et ne jamais confirmer le paiement sur ce marqueur

2026-12-01 | Codex | codex/qmaps-launch-gallery-truth | done, tests de recette ciblés | isoler la réponse illisible de la galerie | garder la fiche et relancer le même lot de photos

2026-12-01 | Codex | codex/qmaps-launch-gallery-truth | done, tests de recette ciblés | confirmer le statut et la visibilité du commerce avant d’annoncer le succès | conserver le choix si la ligne confirmée ne correspond pas

2026-12-01 | Codex | codex/qmaps-launch-gallery-truth | done, tests de recette ciblés | reprendre la lecture de la file des projets admin sans prétendre qu’elle est vide | refaire seulement le même GET et garder le tri

2026-12-01 | Codex | codex/qmaps-launch-gallery-truth | done, tests de recette ciblés | distinguer la fiche de facturation indisponible du plan gratuit au retour de Checkout | relire le commerce puis son abonnement et son reçu sans relancer Checkout

2026-12-01 | Codex | codex/qmaps-merchant-storefront-login-return | done, 97 tests ciblés et TypeScript | reprendre la vitrine marchande après connexion | garder la destination fixe et les droits inchangés

2026-12-01 | Codex | codex/qmaps-native-blocked-publishers-launch | done, recettes Swift/Kotlin/PostgreSQL et compilation Android SDK 36, CI en cours | isoler les éditeurs bloqués à la session courante | vérifier que le même écran propose seulement une reprise de lecture

2026-12-01 | Codex | codex/qmaps-launch-retry-next | done, 1 304 tests web, recette PostgreSQL | relancer les actualités de la fiche après une panne | ne refaire que le GET des actualités

2026-12-01 | Codex | codex/qmaps-launch-retry-next | done, 1 304 tests web, recette PostgreSQL | reprendre les favoris et les collections classiques après connexion | ouvrir seulement une collection autorisée

2026-12-01 | Codex | codex/qmaps-launch-retry-next | done, 1 304 tests web, recette PostgreSQL | reprendre le catalogue de devis sans perdre le brouillon | préférer le commerce sélectionné et revérifier le choix à la lecture

2026-12-01 | Codex | codex/qmaps-launch-retry-next | done, 1 304 tests web, recette PostgreSQL | soumettre le motif de rejet déjà affiché | refuser un motif effacé ou vide

2026-12-01 | Codex | codex/qmaps-launch-retry-next | done, 1 304 tests web, recette PostgreSQL | ignorer les réponses obsolètes du portail de facturation | isoler le compte courant et éviter un double appel

2026-12-01 | Codex | codex/qmaps-launch-content-recovery | done, 1 285 tests web et recettes PostgreSQL/Swift ciblées | confirmer la création d’une collection avant d’effacer la saisie | relire la même collection sans répéter l’écriture

2026-12-01 | Codex | codex/qmaps-launch-content-recovery | done, 1 285 tests web et recettes PostgreSQL/Swift ciblées | isoler le résumé de fermeture au compte courant | vérifier les retours tardifs et relancer seulement la lecture

2026-12-01 | Codex | codex/qmaps-launch-content-recovery | done, 1 285 tests web et recettes PostgreSQL/Swift ciblées | exclure les fiches masquées avant le plafond des annonces publiques | garder le ciblage sans enregistrer d’impression

2026-12-01 | Codex | codex/qmaps-launch-content-recovery | done, 1 285 tests web et recettes PostgreSQL/Swift ciblées | refuser l’approbation des emplacements d’annonces sans rendu | conserver la pause, le refus et la fin des anciennes campagnes

2026-12-01 | Codex | codex/qmaps-launch-content-recovery | done, 1 285 tests web et recettes PostgreSQL/Swift ciblées | cibler le reçu Checkout dans le guide Stripe Sandbox | vérification SQL de préproduction en lecture seule sur huit cas isolés

2026-12-01 | Codex | codex/qmaps-launch-content-recovery | done, 1 285 tests web et recettes PostgreSQL/Swift ciblées | charger indépendamment les actualités et la disponibilité iOS | relire seulement la section en échec sans soumettre de demande

2026-12-01 | Codex | codex/qmaps-native-report-confirmation | done, recettes Swift/Kotlin et PostgreSQL isolé | confirmer le signalement natif par un reçu 204 sans corps | conserver le motif et éviter un renvoi si le résultat est incertain

2026-12-01 | Codex | codex/qmaps-launch-routing-receipts | done, 1 270 tests sur la suite complète | reprendre l’écran marchand demandé après connexion | garder l’accès marchand et les destinations fixes

2026-12-01 | Codex | codex/qmaps-launch-routing-receipts | done, 1 270 tests sur la suite complète | garder prix, note, ouverture et services lors d’une recherche affinée | vérifier URL et requête sans garder position ni curseur

2026-12-01 | Codex | codex/qmaps-launch-routing-receipts | done, 1 270 tests sur la suite complète | afficher le bouton d’action publié sur la fiche canonique | vérifier la séparation brouillons et actualités dans les deux routes de recette

2026-12-01 | Codex | codex/qmaps-launch-routing-receipts | done, 1 270 tests sur la suite complète | confirmer la décision classique sur la version exacte de la demande | vérifier les conflits admin et relire sans muter

2026-12-01 | Codex | codex/qmaps-native-waitlist-confirmation | done, recettes Swift/Kotlin et PostgreSQL isolé | confirmer l’inscription native avec un reçu 201 en attente | garder la saisie sans renvoyer la demande et vérifier la CI native sans publication en boutique

2026-12-01 | Codex | codex/qmaps-launch-actions-next | done, 1 251 tests sur la suite complète | ouvrir le formulaire pro depuis l’adresse d’inscription | conserver la connexion distincte sans créer de compte

2026-12-01 | Codex | codex/qmaps-launch-actions-next | done, 1 251 tests sur la suite complète | proposer un itinéraire pour le point officiel de la fiche QMAPS | vérifier le lien sur une fiche publique sans appeler Google

2026-12-01 | Codex | codex/qmaps-launch-actions-next | done, 1 251 tests sur la suite complète | reconnaître les variantes de saisie des zones de devis | conserver chaque critère explicite en recette

2026-12-01 | Codex | codex/qmaps-launch-actions-next | done, 1 251 tests sur la suite complète | confirmer le reçu de l’examen d’un avis | relire seulement l’entrée d’audit sans modifier le statut public

2026-12-01 | Codex | codex/qmaps-launch-actions-next | done, 1 251 tests sur la suite complète | refuser un compte facturation d’un autre propriétaire après transfert | vérifier Checkout et portail uniquement en simulation

2026-12-01 | Codex | codex/qmaps-launch-recovery-next | done, 1 228 tests sur la suite complète | confirmer la session du lien de réinitialisation classique | vérifier avec l’événement Auth synthétique et bloquer une session remplacée

2026-12-01 | Codex | codex/qmaps-launch-recovery-next | done, 1 228 tests sur la suite complète | ouvrir la liste d’attente depuis la fiche publique qui la propose | garder la fiche après connexion et revérifier sans inscription réelle

2026-12-01 | Codex | codex/qmaps-launch-recovery-next | done, 1 228 tests sur la suite complète | conserver le brouillon du menu pendant le téléversement | ignorer la réponse tardive après annulation

2026-12-01 | Codex | codex/qmaps-launch-recovery-next | done, 1 228 tests sur la suite complète | rendre les anciennes revendications accessibles dans la file classique | paginer sans sauter une demande en recette PostgreSQL

2026-12-01 | Codex | codex/qmaps-launch-recovery-next | done, 1 228 tests sur la suite complète | refuser un événement webhook du mauvais mode Stripe | avant toute lecture ou écriture en simulation

2026-12-01 | Codex | codex/qmaps-visibility-and-launch | done, 265 tests ciblés | confirmer la désactivation et la réactivation classiques au bon état | vérifier le rôle admin existant et rejouer seulement la lecture si le reçu manque

2026-12-01 | Codex | codex/qmaps-visibility-and-launch | done, 265 tests ciblés | relancer la disponibilité de la liste d’attente sans envoyer de demande | ne montrer le formulaire qu’après confirmation sur la même fiche

2026-12-01 | Codex | codex/qmaps-visibility-and-launch | done, 265 tests ciblés | récupérer un catalogue d’annonces indisponible | retrouver le commerce sélectionné sans modifier de campagne

2026-12-01 | Codex | codex/qmaps-visibility-and-launch | done, 265 tests ciblés | relire l’historique au retour de Checkout | retrouver le reçu simulé sans appel Stripe ni paiement

2026-12-01 | Codex | codex/qmaps-business-submission-and-launch | done, 142 tests ciblés | reprendre l’ajout de fiche après connexion et vérifier le reçu exact | garder la saisie et relire le même identifiant sans nouvelle écriture

2026-12-01 | Codex | codex/qmaps-business-submission-and-launch | done, 142 tests ciblés | garder avant envoi les champs de revendication si la relecture échoue | confirmer la reprise sans POST

2026-12-01 | Codex | codex/qmaps-business-submission-and-launch | done, 142 tests ciblés | confirmer la bonne version de l’avis avant le succès de masquage ou restauration | préserver le motif et ne pas journaliser un reçu absent

2026-12-01 | Codex | codex/qmaps-business-submission-and-launch | done, 142 tests ciblés | vérifier les reçus et abonnements avec deux marchands sur PostgreSQL | relire chacun ses données et vérifier le rollback sans Stripe réel

2026-12-01 | Codex | codex/qmaps-thread-receipts-and-launch | done, 178 tests ciblés | garder le brouillon de message jusqu’au reçu exact | relire sans mutation et réutiliser le même identifiant pour un renvoi volontaire

2026-12-01 | Codex | codex/qmaps-thread-receipts-and-launch | done, 178 tests ciblés | remettre le lien HTTPS saisi dans les actualités sur la fiche publique canonique | confirmer en recette API et garder la compatibilité avec l’API déjà servie

2026-12-01 | Codex | codex/qmaps-thread-receipts-and-launch | done, 178 tests ciblés | inclure les avis fiables et à examiner dans les avis non masqués | comparer à la politique publique sur PostgreSQL jetable

2026-12-01 | Codex | codex/qmaps-thread-receipts-and-launch | done, 178 tests ciblés | relancer la lecture des commerces admissibles aux plans | ne lancer Checkout que depuis un choix confirmé

2026-12-01 | Codex | codex/qmaps-compose-and-launch | done, 190 tests ciblés | chercher un destinataire au-delà des 25 premiers profils et reprendre après connexion | confirmer une lecture ou un seul fil sans envoyer de message réel

2026-12-01 | Codex | codex/qmaps-compose-and-launch | done, 190 tests ciblés | distinguer contenu préparé et publication visible sur une fiche active | vérifier bouton et publication lors d’une activation simulée, sans seconde écriture

2026-12-01 | Codex | codex/qmaps-compose-and-launch | done, 190 tests ciblés | bloquer l’approbation classique quand la fiche associée ne peut pas être vérifiée | permettre seulement une relecture ciblée ou un refus indépendant

2026-12-01 | Codex | codex/qmaps-compose-and-launch | done, 190 tests ciblés | empêcher un reçu de Checkout hors périmètre ou incomplet | permettre la relivraison d’un événement QMAPS incomplet sans écriture

2026-12-01 | Codex | codex/qmaps-auth-confirmation-and-launch | done, 143 tests ciblés | confirmer la session classique et conserver le courriel entre formulaires | vérifier les retours client, l’inscription à confirmer et les erreurs sans compte réel

2026-12-01 | Codex | codex/qmaps-auth-confirmation-and-launch | done, 143 tests ciblés | confirmer le logo et les points forts exacts avant d’annoncer le succès | préserver la saisie sous le compte et la fiche édités

2026-12-01 | Codex | codex/qmaps-auth-confirmation-and-launch | done, 143 tests ciblés | retrouver un ancien profil admin par UUID via les colonnes déjà autorisées | confirmer la lecture sans courriel en PostgreSQL jetable

2026-12-01 | Codex | codex/qmaps-auth-confirmation-and-launch | done, 143 tests ciblés | distinguer panne Auth et session expirée pour Checkout et le portail | vérifier le 503 sans déclencher de session Stripe

2026-12-01 | Codex | codex/qmaps-review-history-and-launch | done, 155 tests ciblés | offrir la connexion et distinguer une panne de lecture des avis d’une vraie liste vide | vérifier les deux sites et un seul affichage par avis, même sans fiche

2026-12-01 | Codex | codex/qmaps-review-history-and-launch | done, 155 tests ciblés | confirmer la fiche et l’ordre exacts des photos avant d’annoncer la sauvegarde | relancer le GET seul et conserver la saisie si le reçu manque

2026-12-01 | Codex | codex/qmaps-review-history-and-launch | done, 155 tests ciblés | permettre la pause d’une campagne dont la fiche n’est pas lisible | vérifier en recette PostgreSQL sans révéler la fiche

2026-12-01 | Codex | codex/qmaps-review-history-and-launch | done, 155 tests ciblés | ne pas détourner le retour d’une préproduction oubliée vers qmaps.ca | refuser l’origine navigateur inconnue avant tout appel Stripe simulé

2026-12-01 | Codex | codex/qmaps-deletion-and-launch-receipts | 135 tests ciblés réussis | reprendre la fermeture de compte après connexion et confirmer un reçu exact | conserver le brouillon et relire une écriture incertaine sans la rejouer

2026-12-01 | Codex | codex/qmaps-deletion-and-launch-receipts | 135 tests ciblés réussis | ne pas conserver l’ancien repère après le déménagement d’une fiche marchande | vérifier le retrait du point et préserver le point pour un ajout de local seul

2026-12-01 | Codex | codex/qmaps-deletion-and-launch-receipts | 135 tests ciblés réussis | lire le total des catégories et distinguer l’indisponibilité d’un vrai zéro | relancer seulement les lectures admin

2026-12-01 | Codex | codex/qmaps-deletion-and-launch-receipts | 135 tests ciblés réussis | distinguer panne de lecture et refus dans Checkout et portail | n’ouvrir aucune session Stripe sans propriété vérifiée

2026-12-01 | Codex | codex/qmaps-served-pwa-manifest | 41 tests ciblés réussis et build vérifié | servir le manifeste PWA JSON et garder l’ancien chemin | vérifier Content-Type, lien HTML et alias sur les deux domaines

2026-12-01 | Codex | codex/qmaps-confirm-profile-and-launch | 145 tests ciblés réussis | confirmer la sauvegarde du nom sous le bon compte | préserver la saisie et relire une écriture incertaine sans la rejouer

2026-12-01 | Codex | codex/qmaps-confirm-profile-and-launch | 145 tests ciblés réussis | afficher et enregistrer exactement les minutes des horaires hebdomadaires et exceptionnels | vérifier les deux éditeurs sans modifier d’horaire réel

2026-12-01 | Codex | codex/qmaps-confirm-profile-and-launch | 145 tests ciblés réussis | distinguer les ressources de lancement valides d’une page de repli | vérifier les trois formats sur les deux domaines, garder la lecture légale manuelle

2026-12-01 | Codex | codex/qmaps-confirm-profile-and-launch | 145 tests ciblés réussis | conserver les dates reçues sur l’article unique lors d’une annulation Stripe Basil | vérifier les événements simulés, sans paiement ni appel Stripe

2026-12-01 | Codex | codex/qmaps-launch-account-actions | 79 tests ciblés réussis | distinguer connexion, panne et liste de notifications vide chez le client | vérifier le retour à la page et le reçu de lecture avant tout changement d’affichage

2026-12-01 | Codex | codex/qmaps-launch-account-actions | 79 tests ciblés réussis | ne pas proposer de nouvelle fiche ou afficher le mauvais compte lors d’une panne du catalogue marchand | relire les commerces sans écriture

2026-12-01 | Codex | codex/qmaps-launch-account-actions | 79 tests ciblés réussis | confirmer la version, la décision et le compte administrateur avant de journaliser le signalement | conserver la note et relire sans rejouer une décision incertaine

2026-12-01 | Codex | codex/qmaps-project-publication-receipts | 74 tests ciblés réussis | confirmer la publication sous le bon compte, relire le même identifiant et signaler les photos non confirmées | vérifier le parcours invité sans créer de projet réel

2026-12-01 | Codex | codex/qmaps-project-publication-receipts | 74 tests ciblés réussis | afficher l’état de revendication enregistré et séparer l’édition du profil et de l’activité | vérifier les éditeurs sans changer la vérification

2026-12-01 | Codex | codex/qmaps-project-publication-receipts | 74 tests ciblés réussis | isoler le journal d’audit par compte et filtre et rendre une panne relançable | vérifier les lectures sans décision réelle

2026-12-01 | Codex | codex/qmaps-verified-claim-receipts | 69 tests ciblés réussis | confirmer la revendication classique sous le bon compte et ne pas rejouer un envoi perdu | vérifier les deux entrées de fiche sur le web sans envoyer de demande

2026-12-01 | Codex | codex/qmaps-launch-project-and-claim | 107 tests ciblés réussis | ouvrir la demande depuis les guides de projets et relancer les lectures privées sous le bon compte | vérifier les boutons en invité sans créer de projet

2026-12-01 | Codex | codex/qmaps-launch-project-and-claim | 107 tests ciblés réussis | diriger les deux boutons de revendication vers la même vérification | confirmer qu’ouvrir la fiche ne crée aucune demande

2026-12-01 | Codex | codex/qmaps-launch-project-and-claim | 107 tests ciblés réussis | confirmer le lien TAKATAK exact avant d’annoncer l’association | vérifier les refus, le brouillon et la relecture seule en recette

2026-12-01 | Codex | codex/qmaps-launch-project-and-claim | 107 tests ciblés réussis | enregistrer les reçus Stripe anciens et Basil sans modifier le plan | vérifier les événements simulés sans Stripe réel

2026-12-01 | Codex | codex/qmaps-native-news-receipts | recettes Kotlin, Swift et PostgreSQL réussies | vérifier le reçu de publication et relire seulement le fil du bon commerce en cas de doute | vérifier les builds natifs et le SHA web sans publier en boutique

2026-12-01 | Codex | codex/qmaps-launch-customer-merchant-checks | 73 tests ciblés réussis | garder les réponses tardives et les brouillons sous le bon devis | vérifier les relances en lecture sans envoyer de message réel

2026-12-01 | Codex | codex/qmaps-launch-customer-merchant-checks | 73 tests ciblés réussis | réserver les annonces ciblées aux pages qui correspondent | vérifier des annonces simulées sur les deux domaines sans compter d’impression réelle

2026-12-01 | Codex | codex/qmaps-launch-customer-merchant-checks | 73 tests ciblés réussis | réunir transfert, état de la demande et audit en une transaction | vérifier le refus sur l’ancienne API et le retour arrière sur base jetable

2026-11-30 | Codex | codex/qmaps-native-merchant-creation | recettes Kotlin et Swift réussies, compilation SDK 36 réussie | confirmer la création d’une fiche seulement avec reçu et retrouver la connexion si la session d’origine a expiré | vérifier la CI Android et iOS sans publier en boutique

2026-11-30 | Codex | codex/qmaps-launch-flow-recovery | 189 tests ciblés réussis | attendre le reçu prévu pour un avis, un retrait ou une réponse | vérifier la connexion et les reçus simulés sur les deux domaines

2026-11-30 | Codex | codex/qmaps-launch-flow-recovery | 189 tests ciblés réussis | distinguer une indisponibilité des demandes de projet d’une liste vide | relire zones et devis sans renvoyer d’offre

2026-11-30 | Codex | codex/qmaps-launch-flow-recovery | 189 tests ciblés réussis | préserver le type commerce ou service lors d’une modification de catégorie | vérifier l’édition et l’historique sans écrire de catégorie réelle

2026-11-30 | Codex | codex/qmaps-bookmark-confirmation | 223 tests ciblés réussis | confirmer un retrait de favori une seule fois puis relancer la lecture sans rejouer le retrait | vérifier les deux domaines

2026-11-30 | Codex | codex/qmaps-bookmark-confirmation | 223 tests ciblés réussis | conserver la saisie boutique et publications en cas de panne de relecture | vérifier le reçu exact de la publication

2026-11-30 | Codex | codex/qmaps-bookmark-confirmation | 223 tests ciblés réussis | ne pas journaliser un recalcul de modération non confirmé | vérifier un résultat frais et du bon avis

2026-11-30 | Codex | codex/qmaps-bookmark-confirmation | 223 tests ciblés réussis | préserver le plan Stripe courant après un ancien événement Checkout | vérifier les reçus et l’ordre des événements en recette

2026-11-30 | Codex | codex/qmaps-native-account-receipts | recettes Swift et Kotlin réussies | confirmer le code avant d’ouvrir la session Android ou iOS et conserver un reçu non confirmé | vérifier Swift, Android et les lancements CI

2026-11-30 | Codex | codex/qmaps-native-account-receipts | compilation SDK 36 réussie | attendre le catalogue Android réinitialisé avant la capture et le clic | vérifier sur émulateur sans affaiblir les assertions

2026-11-30 | Codex | codex/qmaps-launch-publication-confirmation | 72 tests ciblés réussis | conserver la révision du commerçant si ses catégories ou son activation ne sont pas confirmées | vérifier la publication en recette et la connexion invitée sur les deux domaines

2026-11-30 | Codex | codex/qmaps-launch-publication-confirmation | 72 tests ciblés réussis | ne pas présenter une file de modération indisponible comme vide | vérifier une relance en lecture et le refus d’accès invité

2026-11-30 | Codex | codex/qmaps-native-credits-admin-notes | crédits Kotlin et Swift validés et compilation SDK Android réussie | afficher les sept crédits FLEXS dans les deux apps natives | vérifier Kotlin, Swift et la CI d’installation

2026-11-30 | Codex | codex/qmaps-native-credits-admin-notes | 33 tests ciblés réussis | conserver une note de modération non confirmée sans répéter son envoi | vérifier sans écrire dans la console réelle

2026-11-30 | Codex | codex/qmaps-account-confirmation-next | 108 tests ciblés réussis | afficher une inscription ou une récupération non confirmée sans ouvrir silencieusement l’espace | vérifier la portée des reçus simulés sur les deux domaines sans créer de compte

2026-11-30 | Codex | codex/qmaps-account-confirmation-next | 108 tests ciblés réussis | conserver le brouillon de profil et attendre un reçu exact avant de confirmer la modification | vérifier la CI sans éditer de fiche réelle

2026-11-30 | Codex | codex/qmaps-stripe-terminal-order | 53 tests ciblés et recette PostgreSQL réussis | conserver le nouvel abonnement quand arrive un ancien événement d’annulation ou d’expiration | vérifier le webhook simulé et les reçus sur PostgreSQL jetable

2026-11-30 | Codex | codex/qmaps-launch-customer-reliability | 134 tests ciblés réussis | relancer les résultats de ville et la taxonomie de catégorie après une panne | vérifier les relances en lecture seule sur les deux domaines

2026-11-30 | Codex | codex/qmaps-launch-customer-reliability | 134 tests ciblés réussis | distinguer un menu public indisponible d’un menu réellement vide | vérifier les lectures hors production sans toucher au menu réel

2026-11-30 | Codex | codex/qmaps-launch-customer-reliability | 134 tests ciblés réussis | ne pas masquer une suspension de publication derrière un ancien consentement | vérifier la CI sans changer de statut réel

2026-11-30 | Codex | codex/qmaps-account-action-recovery | 202 tests ciblés réussis | conserver le code de récupération tant qu’il n’a pas été confirmé dans l’historique | vérifier l’entrée invitée et les deux parcours sur les deux domaines sans créer de compte

2026-11-30 | Codex | codex/qmaps-account-action-recovery | 202 tests ciblés réussis | bloquer le double envoi d’une revendication et retrouver son statut après un reçu perdu | vérifier la CI sans envoyer de revendication réelle

2026-11-30 | Codex | codex/qmaps-account-action-recovery | 202 tests ciblés réussis | relancer uniquement l’aperçu d’une photo signalée sans quitter la file | vérifier la CI sans décision de modération

2026-11-30 | Codex | codex/qmaps-account-action-recovery | 202 tests ciblés réussis | proposer uniquement les emplacements d’annonces qui existent côté public | préserver l’historique des annonces sans publier

2026-11-30 | Codex | codex/qmaps-native-owner-waitlist | 71 tests ciblés et recette PostgreSQL réussis | traiter les demandes de liste d’attente avec confirmation et pagination stable, sans activer l’accueil | vérifier séparément le SHA web et la disponibilité de l’API

2026-11-30 | Codex | codex/qmaps-public-flow-next | 180 tests ciblés réussis | confirmer une seule demande de liste d’attente après un reçu valide | vérifier l’accès invité sur les deux domaines sans créer de demande

2026-11-30 | Codex | codex/qmaps-public-flow-next | 180 tests ciblés réussis | exiger le verdict attendu avant d’annoncer l’attribution ou le refus d’une fiche | vérifier la CI sans prendre de décision réelle

2026-11-30 | Codex | codex/qmaps-public-flow-next | 180 tests ciblés réussis | enregistrer les nouvelles campagnes sous le nom exact de la ville publique | vérifier la CI sans publier ni modifier d’anciennes annonces

2026-12-01 | Codex | codex/qmaps-menu-cad-price | 38 tests ciblés réussis, 4 régressions reproduites avant correction | accepter la virgule et préserver le prix exact du menu en cents | vérifier la CI sans écrire dans le menu de production

2026-12-01 | Codex | codex/qmaps-closure-receipt | 51 tests ciblés réussis | conserver la confirmation d’une fermeture même si la file ne se recharge pas | vérifier la CI sans effectuer de fermeture réelle

2026-11-30 | Codex | codex/qmaps-storefront-proof-retry | 50 tests ciblés réussis | distinguer une visibilité inconnue d’une fiche non publique et relancer la vérification | confirmer la CI sans modifier les droits

2026-11-30 | Codex | codex/qmaps-native-storefront-next | testé | garder la recherche d’origine dans le lien de retour d’une fiche de la liste ou de la carte | vérifier le clic et le retour sur les deux domaines

2026-12-01 | Codex | codex/qmaps-classic-projects-gate | testé localement | expliquer l’accès classique avant toute saisie de projet et reprendre le formulaire après connexion | vérifier les liens invités sans créer de projet ni changer les comptes

2026-12-01 | Codex | codex/qmaps-checkout-webhook-contract | 42 tests ciblés et reçus vérifiés sur PostgreSQL jetable | reproduire le transfert Checkout vers webhook, la relivraison et le reçu unique sans fournisseur | conserver séparée la preuve Stripe Sandbox

2026-11-30 | Codex | codex/qmaps-native-publication-recovery | 45 tests ciblés réussis | garder la confirmation sur la fiche publiée et relancer la lecture sans republier | vérifier la CI sans publication en production

2026-11-30 | Codex | codex/qmaps-project-launch | testé | permettre de relire le bon projet classique sans le présenter comme introuvable | vérifier la CI et l’entrée invitée sur les deux domaines

2026-11-30 | Codex | codex/qmaps-recommendation-retry | testé | empêcher le retour de recommandations masquées après une lecture échouée et relancer dans le bon compte | vérifier la version et la reprise en invité sur les deux domaines

2026-11-30 | Codex | codex/qmaps-native-post-drafts | 43 tests ciblés réussis | garder un brouillon d’actualité dans le même onglet pour le compte et la fiche concernés | vérifier la CI sans publier en production

2026-12-01 | Codex | codex/qmaps-admin-gate-retry | 43 tests ciblés réussis | reprendre une vérification d’accès indisponible sans ouvrir les files avant autorisation | vérifier la révision intégrée

2026-12-01 | Codex | codex/qmaps-menu-write-receipts | 20 tests ciblés réussis et écritures vérifiées sur PostgreSQL jetable | confirmer les modifications du menu marchand et conserver les saisies non confirmées | vérifier la CI sans modifier les données ni les droits en production

2026-11-30 | Codex | codex/qmaps-campaign-event-pages | 34 tests ciblés réussis, plafond reproduit hors ligne | compter les pages d’événements sans révéler de totaux ou exports partiels | vérifier la CI sans modifier les données ni le schéma

2026-11-30 | Codex | codex/qmaps-admin-report-context | 31 tests ciblés réussis | ouvrir la fiche publique ciblée depuis le signalement sans quitter la file | vérifier la révision intégrée sans modifier les droits ni les données

2026-11-30 | Codex | codex/qmaps-recover-created-merchant-listing | 39 tests ciblés réussis | garder le lien de gestion confirmé et reprendre la lecture des commerces sans recréer la fiche | vérifier la révision sans création réelle

2026-11-30 | Codex | codex/qmaps-directory-media-next | testé | reprendre la galerie au bon lot et empêcher un double envoi du même formulaire | vérifier la reprise de lecture invitée sur les deux domaines

2026-11-30 | Codex | codex/qmaps-campaign-metrics | 27 tests ciblés réussis, 4 régressions reproduites avant correction | distinguer les mesures confirmées des lectures en cours ou refusées | vérifier la CI sans modifier les données de campagne

2026-11-30 | Codex | codex/qmaps-admin-versions | 48 tests ciblés réussis | afficher séparément les révisions vérifiables du web et de l’API avec un état explicite si une preuve manque | vérifier la révision intégrée

2026-11-30 | Codex | codex/qmaps-verify-merchant-listing-creation | testé | garder le brouillon et vérifier la session affichée avant de créer une fiche | vérifier la CI sans création réelle

2026-11-30 | Codex | codex/qmaps-next-launch-check | testé | garder le prix, la note et Ouvert maintenant au retour d’une fiche ou dans un lien | vérifier l’envoi des critères et la révision sur les deux domaines

2026-11-30 | Codex | codex/qmaps-checkout-return | 51 tests ciblés réussis, 3 régressions reproduites avant correction | garder le commerce choisi et revérifier l’état enregistré sans déduire un paiement du retour de Checkout | vérifier la CI sans paiement ni appel au fournisseur

2026-11-30 | Codex | codex/qmaps-admin-refresh | 42 tests ciblés réussis | recharger les compteurs et les quatre files de l’administration sans toucher les autres comptes | vérifier la révision web intégrée

2026-11-30 | Codex | codex/qmaps-profile-resume | testé | empêcher le formulaire marchand d’écraser une mise à jour déjà détectée et conserver le brouillon | vérifier la révision web sans écriture en production

2026-11-30 | Codex | codex/qmaps-customer-launch-recovery | testé | reprendre la lecture des avis sans répéter l’envoi et conserver la confirmation d’une écriture réussie | vérifier la reprise invitée sur les deux domaines

2026-11-30 | Codex | codex/qmaps-claim-eligibility-refresh | testé | revérifier si la fiche accepte une demande après un refus ou un conflit | vérifier la CI sans créer de revendication en ligne

2026-11-30 | Codex | codex/qmaps-merchant-support | 19 tests ciblés réussis | relier l’aide de facturation au courriel commerçant publié et au centre d’aide | confirmer la révision intégrée sans envoyer de message ni ouvrir de session de paiement

2026-11-30 | Codex | codex/qmaps-sponsored-list-retry | 23 tests ciblés réussis | distinguer une lecture impossible d’une vraie absence de campagnes et recharger le même commerce | vérifier la CI sans changement des données ni des droits

2026-11-30 | Codex | codex/qmaps-track-opened-directory-listings | testé | enregistrer une fiche native réellement ouverte pour le compte vérifié même en accès direct | vérifier la révision web et l’absence d’écriture en invité

2026-11-30 | Codex | codex/qmaps-merchant-storefront-bridge | recette ciblée réussie | ouvrir la vitrine publique vérifiée depuis le commerce géré | vérifier la CI sans rendre une fiche privée publique

2026-11-30 | Codex | codex/qmaps-closure-confirmation | 34 tests ciblés réussis | lier la confirmation à son dossier et à l’administrateur affiché, et l’effacer à la fermeture du volet | vérifier la CI de la révision intégrée

2026-11-30 | Codex | codex/qmaps-checkout-single-flight | 45 tests ciblés réussis, 3 régressions reproduites avant correction | garder un seul Checkout actif sur la page et ignorer une réponse après l’avoir quittée | vérifier la CI sans appel au fournisseur

2026-11-30 | Codex | codex/qmaps-native-photo-entry | testé | ouvrir la galerie de la bonne fiche native depuis le site public | tester le passage invité, la connexion, le téléversement et l’exclusion des exemples

2026-11-30 | Codex | codex/qmaps-merchant-publish-lifecycle | recette ciblée réussie | empêcher le double envoi d’une actualité et conserver le brouillon en cas de refus | vérifier la CI sans publier de contenu en production

2026-11-30 | Codex | codex/qmaps-sponsored-budget | 21 tests ciblés réussis, 3 régressions reproduites avant correction | conserver le montant indicatif exact dans les deux parcours de brouillon | vérifier la CI sans publication ni paiement

2026-11-30 | Codex | codex/qmaps-admin-moderation | 23 tests ciblés réussis | recharger les signalements après un conflit ou un défaut de lecture sans répéter une décision | vérifier la révision web intégrée

2026-11-30 | Codex | codex/qmaps-keep-photo-upload-intent | testé | retrouver l’ajout de média après connexion et garder les bons résultats lors d’une recherche rapide | tester le chargement de session, la destination locale et la reprise de recherche

2026-11-30 | Codex | codex/qmaps-storefront-public-posts-kind | recette HTTP et Chromium réussie | séparer les annonces publiées du bouton d’action de la vitrine | vérifier la CI et conserver les brouillons invisibles

2026-11-30 | Codex | codex/qmaps-billing-session-recovery | 38 tests ciblés réussis hors ligne | guider les marchands vers la reconnexion après un refus 401 et distinguer une panne de paiement | vérifier la CI sans appel au fournisseur

2026-11-30 | Codex | codex/qmaps-account-recovery | 35 tests ciblés réussis | garder l’inscription et la récupération dans le bon formulaire, avec une requête à la fois | vérifier la révision web intégrée

2026-11-30 | Codex | codex/qmaps-reliable-merchant-statistics | testé | empêcher le mélange entre périodes et distinguer les erreurs des vrais zéros | reproduire les réponses lentes, le changement de compte et la limite de l’historique

2026-11-30 | Codex | codex/qmaps-connect-native-favourites | testé | ouvrir les vrais favoris de l’annuaire depuis Collections sans mélanger les comptes | vérifier le parcours invité et la CI

2026-11-30 | Codex | codex/qmaps-merchant-real-notifications | 83 tests web ciblés réussis et lecture persistée sur PostgreSQL jetable | afficher les notifications réelles du compte marchand | vérifier la CI sans ajouter de producteurs ni déclencher de paiement

2026-11-30 | Codex | codex/qmaps-services-entry | 42 tests ciblés réussis | aiguiller les raccourcis Services vers une catégorie active ou la recherche, même si la taxonomie est indisponible | vérifier la révision web intégrée

2026-11-30 | Codex | codex/qmaps-connect-discovery-navigation | testé | relier les accès du menu Plus et du profil aux vraies pages QMAPS | vérifier les liens publics et les raccourcis de services

2026-11-30 | Codex | codex/qmaps-storefront-claim-handoff | recette PostgreSQL et web réussie | ouvrir la bonne fiche dans le gestionnaire après approbation | vérifier la CI et conserver le contrôle de propriété

2026-11-30 | Codex | codex/qmaps-admin-flow | recette PostgreSQL et web réussie | conserver et contrôler les photos signalées sur les fiches masquées | vérifier la CI, le statut et les droits par rôle

2026-11-30 | Codex | codex/qmaps-directory-preference-reconnect | testé sur PostgreSQL jetable | conserver l’ordre des consultations et prouver la persistance isolée après reconnexion | vérifier la CI de la révision exacte sans action de production

2026-11-30 | Codex | codex/qmaps-shop-functional-fix | 26 tests de vitrine et contenu réussis, accès confirmé sur PostgreSQL jetable | afficher le vrai bouton d’action et son état pour le commerce sélectionné | vérifier la CI sans publication ni paiement de recette

2026-11-30 | Codex | codex/qmaps-real-recent-history | testé en recette | ouvrir les consultations réelles depuis le menu Plus, avec lecture isolée par compte | vérifier la connexion, les états sans données et le basculement de compte

2026-11-30 | Codex | codex/qmaps-verified-restaurant-categories | recette PostgreSQL et API réussie, non publié | classer les restaurants attestés sans modifier les catégories commerçant ni le retrait du catalogue | confirmer la CI de la révision exacte et l’aperçu opérateur sur le registre courant

2026-11-30 | Codex | codex/qmaps-sponsored-drafts-reviewed-sitemap | tests ciblés réussis | enregistrer un brouillon de campagne réel sans le facturer et indexer les quinze fiches montréalaises qui ont été revues | confirmer les deux domaines et la navigation invitée

2026-11-30 | Codex | codex/qmaps-paginate-category-hubs | tests ciblés réussis | utiliser la vraie pagination dans les catégories et ouvrir la recherche complète depuis une ville | vérifier le clic sur les deux domaines

2026-11-30 | Codex | codex/qmaps-public-merchant-posts | testé sur fiche et navigateur en recette | afficher les actualités publiques sur leur fiche sans changer les permissions | vérifier la CI et la prochaine version web sans publication réelle de contenu

2026-11-30 | Codex | codex/qmaps-audit-workflow-corrections | recette ciblée réussie | permettre la nouvelle demande après refus sur une fiche encore admissible et éviter les faux succès publicitaires | vérifier la CI en conservant les permissions et l’absence de paiement réel

2026-11-30 | Codex | codex/qmaps-hide-demo-activity | constat public, tests ciblés réussis | retirer les fiches de démonstration du fil Activité sans masquer les vrais commerces | confirmer les contrôles sur main et la version web publiée

2026-11-30 | Codex | codex/qmaps-pilot-pin-verifier | 28 tests hors ligne réussis, 15/15 correspondances avec le manifeste réel | distinguer le contrôle initial du pilote et la vérification explicite des épingles attestées | vérifier les deux domaines seulement après application opérateur du lot correspondant

2026-11-30 | Codex | codex/qmaps-verified-map-pins → PR #84 | testé sur PostgreSQL et PostGIS jetables, synchronisé avec main, non appliqué | conserver l’opérateur réversible d’épingles et les vérifications de revendication et de lancement | relancer la CI sur la révision intégrée, puis vérifier l’aperçu opérateur avant tout changement en production

2026-11-30 | Codex | codex/qmaps-owned-directory-map | testé en local, 642 tests et Chromium mobile/bureau réussis | afficher les résultats géolocalisés déjà chargés sur une carte sans service externe | vérifier la CI et le site après publication du web

2026-11-30 | Codex | codex/qmaps-auth-launch-fixture | testé en CI | rejouer les quatre comptes en PostgreSQL jetable et consigner la parité FLEXS en production | garder séparées les recettes authentifiée de production et Stripe Sandbox

2026-11-29 | Codex | codex/qmaps-claim-owned-directory | tests web ciblés réussis, non déployé | ajouter la revendication vérifiée et l’édition des fiches préinscrites dans PostgreSQL QMAPS | valider les migrations PostgreSQL et le parcours authentifié avant mise en ligne

2026-11-29 | Codex | codex/qmaps-launch-pagination-receipt | documenté | mettre les consignes opérateur à jour après la bascule paginée #81 | suivre le pilote avant la publication du catalogue complet

2026-11-29 | Codex | codex/qmaps-flexs-paged-search-ready → PR #81 | déployé et vérifié | recherche paginée sur les domaines, 24 puis 11 fiches de Montréal sans doublon | le pilote reste à activer dans qmaps-db, puis contrôler les deux domaines

2026-11-29 | Codex | codex/qmaps-flexs-bulk-promotion | SQL validé sur PostgreSQL embarqué, non publié | publier par famille le catalogue FLEXS de base et retirer uniquement les fiches du lot | vérifier la recette PostgreSQL/PostGIS et la parité avant toute publication autorisée

2026-11-29 | Codex | codex/qmaps-flexs-api-credits | tests unitaires réussis | projeter les crédits des sept sources sans métadonnées privées, 155 634 références compatibles | exécuter la recette API PostgreSQL en CI

2026-11-29 | Codex | codex/qmaps-flexs-parity | testé sur 155 634 fiches et 12 cas hors ligne | vérifier le cliché FLEXS et comparer les identités exactes d’un export visible QMAPS | raccorder l’export opérateur au contrôle sans publier de données

2026-11-29 | Codex | codex/qmaps-flexs-source-credits | testé | créditer les sept sources de fiches de base FLEXS sans engager de publication | vérifier le web déployé puis le lien de base dérivée avant toute activation ODbL

2026-11-29 | Codex | codex/qmaps-native-public-expiry | tests synthétiques Swift et Kotlin réussis | rétablir une fiche publique native après expiration sans réutiliser une réponse d’un autre compte | vérifier les builds et la recette sur simulateur et émulateur dans la CI native

2026-11-29 | Codex | codex/qmaps-owned-closure-classic | testé | couvrir les anciens comptes Google et relier les conditions à la politique de fermeture | valider les liens bilingues en ligne sans ouvrir de session

2026-11-29 | Codex | codex/qmaps-owned-closure-policy | testé | distinguer la fermeture des comptes QMAPS et des anciens comptes web dans les politiques bilingues et corriger l’état de la PR #60 dans le guide | valider la CI et les liens publics sans opération sur les comptes

2026-11-29 | Codex | codex/qmaps-launch-mailbox-proof | testé | consigner la réception des quatre boîtes officielles et distinguer le délai de réponse | vérifier la CI et conserver le SLA humain comme non vérifié

2026-11-27 | Codex | codex/qmaps-owned-console-moderation | testé | ouvrir les signalements de fiches et de photos dans la console PostgreSQL sans passer par l’ancienne connexion | vérifier la CI et le SHA web après fusion

2026-11-27 | Codex | codex/qmaps-coolify-launch-guide | documenté et testé | remplacer les consignes Lovable et Stripe Live par la procédure Coolify et la recette Sandbox | valider la CI, puis appliquer le guide lorsque l’accès Coolify est disponible

2026-11-27 | Codex | codex/qmaps-verify-montreal-pilot | contrôle en lecture seule du lot exact et du reçu privé | prouver la visibilité ou l’absence de chaque fiche sur les deux domaines | tester le contrôle avant la publication autorisée

2026-11-27 | Codex | codex/qmaps-flexs-source-receipt | reçu privé par famille et refus de l’import incomplet | attacher le lot montréalais au dernier chargement ouvert confirmé sans empêcher les retraits | vérifier la recette réelle avant mise à disposition de l’opérateur

2026-11-27 | Codex | codex/qmaps-owned-account-entry | entrées Moi et Créer un compte reliées à l’espace QMAPS | distinguer inscription par identifiant et accès historiques explicites | vérifier les deux parcours invités après déploiement sans créer de compte

2026-11-27 | Codex | codex/qmaps-public-local-actions | bascule des liens d’ajout des pages locales vers Mon commerce QMAPS | éviter d’envoyer les commerçants vers l’ancien annuaire depuis une recherche vide | vérifier les trois parcours publics, sans créer de compte ni de fiche

2026-11-27 | Codex | codex/qmaps-owned-sitemap | sitemap de 32 fiches ON2GO publiques avec liens canoniques QMAPS | remplacer le générateur historique et conserver un build sans réseau | vérifier le XML et une fiche après publication du site

2026-11-27 | Codex | codex/qmaps-directory-default-index | index du tri recommandé validé sur 155 634 fiches FLEXS et catalogue jetable | réduire le temps des premières pages sans changer ordre, curseurs ou visibilité | comparer la CI puis confirmer le déploiement Coolify avant la bascule web et le lot pilote

2026-11-27 | Codex | codex/qmaps-api-release-proof | contrôle API distinct du web, 589 tests et 16 points de lancement réussis | mesurer le SHA inscrit dans l’image Coolify | valider la CI Compose puis contrôler le prochain déploiement API avec SOURCE_COMMIT disponible au build

2026-11-27 | Codex | codex/qmaps-native-directory-pages | contrat vérifié sur 58 pages PostgreSQL et compatibilité préparée | charger par pages de 24 sur Android et iOS et contrôler deux pages sur les domaines | vérifier la CI native et garder le repli jusqu’au déploiement API

2026-11-27 | Codex | codex/qmaps-native-municipal-credit | recettes de décodage Swift et Kotlin réussies, ressources et sources Android compilées avec le SDK 36 | afficher la provenance et la licence des fiches municipales sur Android et iOS | confirmer l’assemblage et les parcours sur émulateur Android et simulateur iOS dans la CI native

2026-11-27 | Codex | codex/qmaps-owned-listing-entry | Chromium 390 et 1 366 px validé avec PostgreSQL jetable | ouvrir directement les fiches QMAPS depuis les cartes et respecter leur retrait | vérifier le déploiement web sur les trois domaines

2026-11-27 | Codex | codex/qmaps-flexs-restaurant-pilot | 15 fiches activées puis retirées sur PostgreSQL jetable | afficher le crédit municipal et préserver avis, favoris et médias au retrait | confirmer la pagination et le crédit sur l’hébergement autorisé avant publication

2026-11-27 | Codex | codex/qmaps-flexs-restaurant-preview | aperçu privé validé sur 5 249 lignes, 15 candidats corroborés | préparer le premier lot Montréal sans écrire en production | revoir les fiches à partir du registre municipal puis valider l’affichage avant import

2026-11-27 | Codex | codex/qmaps-directory-results-api | API validée sur PostgreSQL/PostGIS jetable, non déployée | servir la recherche Québec par pages ordonnées sans modifier les routes existantes | tests HTTP des cinq tris, filtres, curseurs, visibilité et alias navigateur réussis, avec cinq tests unitaires d’horaires et services. Étape suivante : confirmer la charge réelle et le HTTP 200 sur les domaines QMAPS avant la bascule web et l’import public.

2026-11-27 | Codex | codex/qmaps-quebec-directory-stage | 155 634 fiches chargées en privé sur base jetable | retrouver le catalogue FLEXS et préparer l’import Québec avec licences distinctes | vérifier la pagination et la charge avant publication

2026-11-27 | Codex | codex/qmaps-home-nearby-directory | Chromium et API validés sur base jetable | lire la proximité de l’accueil depuis PostgreSQL QMAPS | garder le brouillon jusqu’au HTTP 200 de la route Coolify

2026-11-27 | Codex | codex/qmaps-directory-nearby-api | route API vérifiée sur base jetable | fournir la proximité bornée depuis l’annuaire QMAPS | déployer l’API dans Coolify et contrôler la route avant la bascule web

2026-11-27 | Codex | codex/qmaps-owned-review-entry | parcours testé sur base jetable | raccorder la publication d’avis à l’annuaire QMAPS | valider la CI et les liens d’avis sur les domaines de production

2026-11-27 | Codex | codex/qmaps-owned-merchant-entry | parcours vérifié sur base jetable | ouvrir le formulaire marchand du PostgreSQL utilisé par la recherche | valider la CI et vérifier les boutons publiés sur les domaines QMAPS

2026-11-27 | Codex | codex/qmaps-public-detail-expired-session | correctif vérifié localement | maintenir la fiche publique, la galerie et les avis après expiration de session | valider la CI et le parcours sur les domaines de production

2026-11-27 | Codex | codex/qmaps-on2go-directory | correctif web et import testés sur base jetable | retirer Démo des trois titres d’exemple et préparer les 32 fiches ON2GO de Montréal | valider la CI et le site publié, puis appliquer l’import dans le PostgreSQL QMAPS autorisé

2026-11-26 | Codex | codex/qmaps-mailbox-receipt-guide | guide et grille concordants | préparer la preuve de réception sur les adresses publiées qmaps.ca | valider les boîtes et leur réception avec le responsable autorisé

2026-11-26 | Codex | codex/qmaps-directory-expired-session | validé avec une session révoquée sur base jetable | maintenir la consultation publique de l’annuaire après expiration de session | valider la CI puis vérifier les parcours publics sur les trois domaines

2026-11-26 | Codex | codex/qmaps-home-directory | divergence reproduite et correction testée | raccorder les rangées principales de l’accueil à l’annuaire QMAPS | valider la CI puis vérifier les rangées et la fiche en production

2026-11-26 | Codex | codex/qmaps-role-qa | modes ciblés vérifiés sur PostgreSQL jetable | vérifier commerçant et administrateur séparément sans rejouer le client | exécuter chaque mode lorsque son accès de recette est lié

2026-11-26 | Codex | codex/qmaps-stripe-atomic-receipts | concurrence et reprise vérifiées sur PostgreSQL jetable | rendre atomiques le reçu Stripe et la mise à jour d’abonnement | valider la CI et appliquer la migration uniquement à la préproduction autorisée

2026-11-26 | Codex | codex/qmaps-billing-canceled-display | interface testée | distinguer une annulation effective d’une période encore en cours | valider la CI et confirmer l’annulation dans la recette Stripe Sandbox

2026-11-26 | Codex | codex/qmaps-stripe-existing-subscription | régression et correctif vérifiés | éviter un nouveau Checkout pour un abonnement Stripe en cours | valider la CI puis tester le Checkout et le portail dans Stripe Sandbox

2026-11-26 | Codex | codex/qmaps-stripe-webhook-order | régression et correctif vérifiés | conserver l’état Stripe actuel lors des livraisons hors ordre | valider la CI puis déployer le webhook en préproduction Sandbox autorisée

2026-11-26 | Codex | codex/qmaps-authenticated-qa | procédure prête | documenter la recette Stripe Sandbox QMAPS | confirmer la préproduction et valider Checkout et webhook avec les accès de test

2026-11-26 | Codex | codex/qmaps-authenticated-qa | validé sur base jetable | préparer une recette authentifiée sur les trois domaines | tester sur PostgreSQL jetable puis utiliser les comptes de recette autorisés

2026-11-26 | Taktak | main · PR #39 · ticket 17 | Déployé et vérifié | Origine https://qmaps.takatak.ca autorisée pour les écritures du navigateur : PR #39 fusionnée (7b7dca344f51, CI 4/4 verte), API redéployée dans Coolify (gpzh7f08) ; déconnexion 204 avec la nouvelle origine (avant 403), 204 inchangés pour qmaps.ca/www, origine inconnue toujours 403, connexion refusée aux identifiants (401) et non à l’origine ; script de vérification porté à 12 contrôles, 12/12 OK en direct ; manifeste 7b7dca3 sur les trois domaines. Détail : ticket 17, commentaire 7208666137. | Recette authentifiée de production (comptes de test à créer) et Stripe Sandbox (503 provider_not_configured) inchangés.

2026-11-26 | Codex | taktak/qmaps-takatak-ca-origin → PR #39 | tests complétés | vérifier les trois domaines et la garde d’origine pour les écritures de session | confirmer la CI, le déploiement API et les réponses en production

2026-11-26 | Taktak | main · ticket 17 | Déployé et vérifié | Routage /api/v1/* rétabli sur qmaps.ca, www.qmaps.ca et qmaps.takatak.ca : règle Nginx de la recette (ticket 17, commentaire 7207490545) appliquée dans la configuration personnalisée Coolify de l’app web, redéploiement uq0ofzio8gvo22xjnaippk2z sur b618cde5 ; après l’auto-déploiement de la PR #38 (c757bce3), manifeste qmaps-release.json identique sur les trois domaines et routage revérifié (401 JSON sans session, recherche publique 200 JSON, 413 au-delà de 3 Mio) ; passerelle /qmaps-api inchangée. Détail et preuves : ticket 17, commentaire 7208016685. | Recette authentifiée de production (aucun compte de test documenté ; server/test/live.mjs exige une base locale jetable) et configuration Stripe Sandbox de l’environnement de facturation (fonctions toujours 503 provider_not_configured).

2026-11-26 | Codex | codex/qmaps-live-routing-check | contrôle testé | vérifier les réponses JSON en production sur les deux domaines | valider la CI puis lancer la recette après réparation du routage

2026-11-26 | Codex | codex/qmaps-stripe-receipts | correctif testé | réserver au serveur les reçus de paiement Stripe | valider la CI puis appliquer la migration à la préproduction de facturation

2026-11-26 | Codex | codex/qmaps-billing-retry | correctif testé | corriger l’authentification Checkout et les accusés de réception du webhook | valider la CI puis déployer les trois fonctions en préproduction Stripe Sandbox

2026-11-26 | Codex | codex/owned-recommendations | PR en validation | raccorder les recommandations au PostgreSQL QMAPS | CI PostgreSQL et publication API + frontend

2026-11-26 | Codex | codex/qmaps-directory-tracking | correctif testé localement | vérifier la bascule publique et corriger les événements envoyés à la mauvaise base | CI et vérification du manifeste en production

2026-11-25 | Codex — ChatGPT Work | codex/recherche-publique-postgresql → PR #32 | API déployée et vérifiée | Restauration isolée réussie (4 fiches actives, 1 compte, contrôle d’accès anonyme réussi). Coolify a déployé 35813d74. Montréal et Montreal renvoient les mêmes 3 fiches classées. Pagination de 2 puis 1 fiche, sans doublon. Google Play confirme la réception du bundle 3 dans le brouillon interne, sans testeurs. | Vérifier le déploiement du site après fusion et les parcours de recherche, ville, catégorie et fiche.

2026-11-22 | Codex — ChatGPT Work | codex/recherche-publique-postgresql → PR #32 | Bascule préparée, déploiement du backend Coolify requis | La recherche web, ses catégories et les pages de ville utilisent la lecture paginée PostgreSQL avec classements et annulation des requêtes obsolètes. | Effectuer la bascule après le retour de l’annuaire avec ses résultats de Montréal en production, puis parcourir les fiches avec deux navigateurs. Le site public sert la version vérifiée pendant cette transition.

2026-11-22 | Codex — ChatGPT Work | main · PR #30, #31 et #33 · ticket 17 | Fiche publique vérifiée en production, annuaire validé en CI | L’URL d’une fiche indépendante auparavant introuvable affiche son nom, son adresse, sa galerie, ses avis et un lien qui conserve la fiche à la connexion. Les lectures paginées, les filtres par ville et catégorie, le classement et le blocage d’un éditeur passent sur PostgreSQL. | Déployer le backend existant dans Coolify et vérifier /api/v1/browser/directory avant la bascule web #32. Preuves https://github.com/takatakca/qmaps/issues/17#issuecomment-7075575487

2026-11-22 | Codex — ChatGPT Work | main · PR #29 | Déployé et vérifié | Recherche par nom et ville dans /compte, Android et iOS. Quatre suites réussies, compilation 4 sur émulateur Android et simulateur iPhone. Chrome a vérifié la fiche du bistro et l’entrée commerçant, Firefox a ouvert Yelp for Business. | Captures et fichiers vérifiés https://github.com/takatakca/qmaps/releases/tag/mobile-1.0.0-rc.4 . Google Play et Amazon conservent leurs états distincts.

2026-11-21 | Codex — ChatGPT Work | main · PR #26 à #28 · ticket 17 | Livraison RC3 vérifiée | Onze pièces retéléchargées et contrôlées. Android signé, fermeture de compte et modération testées en production, deux cibles iOS compilées. Amazon examine la compilation 1 pour douze tablettes Fire. Google Play a enregistré le brouillon pour ca.qmaps.mobile. | Confirmer la réception de la compilation 3 dans Play, la signature Apple et la fin du déploiement Coolify de la PR #28. Preuves https://github.com/takatakca/qmaps/issues/17#issuecomment-7073586707

2026-11-21 | Codex — ChatGPT Work | codex/qmaps-migrations-deploiement → ticket 17 | En vérification | Application automatique des migrations sur le volume PostgreSQL existant avant le démarrage de la nouvelle API. | Vérifier la réexécution et le catalogue sur Coolify.

2026-11-21 | Codex — ChatGPT Work | codex/qmaps-moderation-mobile → ticket 17 | En vérification | Signalement et blocage des éditeurs de fiches dans les applications natives, accord sur les règles avant publication. | Tester les deux rôles et la modération sur le service QMAPS.

2026-11-21 | Codex — ChatGPT Work | codex/qmaps-parcours-publics → ticket 17 | En vérification | Suppression de compte depuis Android, iOS et le web, traitement par la console sur PostgreSQL et captures de trois parcours Android. Pages légales bilingues avec Pierre Lévesque, responsable désigné au ticket 17. Textes français et anglais dans le brouillon Amazon. | Exécuter les essais d’intégration et vérifier le déploiement ainsi que les reçus des boutiques.

2026-11-21 | Codex — ChatGPT Work | main · PR #25 · tickets 8 et 17 | Déployé et vérifié | Galerie indépendante, photos des visiteurs et du commerce, couverture et signalements. Les deux rôles ont été testés sur qmaps.ca. Une fiche et trois comptes de contrôle retirés. Restauration PostgreSQL après migration avec trois commerces actifs et zéro compte de test. Version applicative 5796bb4c, 486 tests web, trois suites GitHub vertes. | Version mobile candidate et sept fichiers retéléchargés et contrôlés : https://github.com/takatakca/qmaps/releases/tag/mobile-1.0.0-rc.1 . Amazon reste en brouillon. Les parcours classiques, les consentements du ticket 9 et les boutiques restent à vérifier avant tout retrait de la transition.

2026-11-21 | Codex — ChatGPT Work | codex/qmaps-web-independant → ticket nº 17 | En cours | L’API autonome répond en production sur /api/v1/health et retrouve les deux fiches de Montréal sur /api/v1/places. Raccordement du compte web, de la console propriétaire et des parcours QMAPS à cette même API que les clients mobiles | Tester les cookies, les rôles et la confidentialité en CI et dans Chrome.
2026-11-21 | Codex — ChatGPT Work | codex/qmaps-applications-natives → ticket nº 17 | En cours | Projets Android Kotlin et iOS Swift de QMAPS avec vues natives et API propriétaire sur /api/v1. Le site public et le backend de transition restent accessibles pendant cette livraison | Construire les fichiers installables et conserver les preuves avant soumission aux boutiques.

2026-11-21 | Codex — ChatGPT Work | codex/qmaps-coeur-postgresql → ticket nº 17 | En cours | Instruction TAKTAK du propriétaire vérifiée. La pile auto-hébergée en ligne est la transition. Construction du socle PostgreSQL/PostGIS et de l’API QMAPS indépendants, avec des contrats applicatifs testables. Le catalogue est fictif. | Vérifier le nouveau service isolé, ses comptes, ses permissions et ses médias avant toute substitution de production.

2026-11-21 | Codex — ChatGPT Work | codex/qmaps-api-premier-domaine → main | Vérifié | L’API Auth, le catalogue et les fonctions répondent sous https://qmaps.ca/qmaps-api. Console administrateur vérifiée dans Chrome avec un compte jetable supprimé. Demande de liste d’attente envoyée et annulée. Les premières sauvegardes quotidiennes PostgreSQL et médias ont réussi dans Coolify, rétention de sept par tâche | 486 tests locaux réussis. Une restauration isolée a retrouvé les trois fiches. Vérifier le manifeste après la bascule du client, puis terminer le SMTP et l’accès personnel avec le propriétaire du domaine.

2026-11-21 | Codex — ChatGPT Work | main et codex/qmaps-controles-exploitation | Déployé et vérifié | QMAPS.ca sert 5341b8d9 sur le nouveau Coolify. Chrome affiche les deux fiches de Montréal et protège /console. Trois comptes jetables ont réellement testé connexion, publication, liste d’attente, confidentialité des collections et photo sur ce serveur. Nettoyage des essais confirmé. La sauvegarde PostgreSQL locale est lisible. Signature requise pour toute prochaine intervention | Vérifier le circuit de courriel et le compte personnel du propriétaire. La suite ajoute au bistro ses réservations de démonstration et protège le chargement direct de la console. 484 tests locaux réussis.

2026-11-21 | Codex — ChatGPT Work | main · lancement autonome | en cours | Décision de Matthieu : QMAPS démarre sur une base neuve de démonstration dans Coolify. L’ancienne base Lovable n’est plus un prérequis. Les livraisons #12, #14, #15 et #16 sont fusionnées. Chaque intervenant signe ici ses modifications avec sa branche, ses vérifications et la prochaine étape | Installer le schéma et la console, vérifier les parcours avec des identités de test, puis basculer le site. Conserver le déploiement précédent pour un retour arrière

2026-11-21 | Codex — ChatGPT Work | codex/qmaps-portability-and-parity → PR #13 | active | Mandat du propriétaire : démarrer QMAPS sur une base de test neuve sous Coolify. Console, données de démonstration et migrations versionnées par QMAPS. Services Auth, Storage et API validés sur une pile reconstruite | Déployer et vérifier le nouveau service avant de basculer le client. Conserver les autres projets et leur facturation

2026-11-21 | Codex | codex/collections-galerie → PR #16 | En revue | Collections personnelles et publiques, favoris et galerie de visiteurs sur le schéma existant | CI puis lecture en production. Les API publiques des collections et des photos répondent sur le schéma actuel

2026-11-21 | Codex | codex/liens-commercants → PR #15 | Déployé | Validation des liens web sur les fiches et dans les formulaires commerçants. Livraisons #12 et #14 vérifiées en production | 474 tests réussis, CI verte. Manifeste public 0913ac9 confirmé

2026-11-21 | Codex | codex/recherche-horaires-quebec | en revue | Recherche par services et horaires après minuit. La page Montréal de la PR #12 sert la version 11fd328 vérifiée en production avec Chez Schwartz et La Banquise | Vérifier la CI, le manifeste public et les filtres après déploiement

2026-11-21 | Codex | codex/local-discovery-20261121 → PR #12 | done in source | Fixed Montréal/Montreal discovery, city + category search, distance, favorites, reviews, photos and project entry points after live comparison with Yelp Montréal | Check GitHub CI, production release SHA and Opera after reconnection

2026-11-07 | Codex — ChatGPT Work | codex/sequential-release-20261107 | code terminé, CI finale attendue | KLEAN/REVEW/SEO intégrés successivement; protections Stripe conservées, manifeste ajouté; 451 tests préliminaires passent | confirmer tests du manifeste et CI, publier cible existante seulement après sauvegarde et preuve SHA; Supabase reste séparé

2026-11-01 | REVEW | revew/review-api-handoff | DONE / source CI green / not deployed | Add explicit tenant-bound visibility checks for tracked review IDs; no QMAPS outbound review event producer found, so no automatic deletion-sync assumption. | Exact source 9a74033 passed https://github.com/takatakca/qmaps/actions/runs/41299114132 in51s: 442tests, typecheck, lint and productionbuild. Next: authorized Edge Function deployment and V1 exact-ID confirmation acceptance; no production changes — REVEW

2026-11-01 | REVEW | revew/review-api-handoff | DONE / source CI green / not deployed | Implement scoped review pagination and tenant-bound owner reply API for native V1 consumer; no migration/deployment. | 435 tests, full app typecheck, boundary lint and Vite build passed; new read/v2 reply functions and focused CI ready, no production changes. Exact source 6cc23f2 passed https://github.com/takatakca/qmaps/actions/runs/41298309788 in 1m04s; parent reviewed. Next: coordinator review/merge; owner deploys required Edge Functions and validates authorized source round-trip. — REVEW

2026-10-31 | REVEW | revew/review-api-handoff → PR pending | done: documentation handoff; API implementation requested | Owner requested dedicated review/business APIs for the V1 review cockpit; reviewed existing code, recorded missing capabilities, tenant boundaries and acceptance tests in docs/TAKATAK_REVIEW_API_HANDOFF.md; no source/runtime changes | Next: counterpart agent accepts the contract and implements/tests its own APIs; Drive upload blocked by unavailable connector. — REVEW

# Work log

Newest first, one line per piece of work. Rule: `AGENTS.md` › Work log rule.
Format: `YYYY-MM-DD | agent | branch → PR | status | what | next step`

2026-10-16 | ChatGPT | main | done, CI successful, production blocked | Last code SHA 731ba7a9 CI 38943539936 green; draft edits, category consistency, listing search reliability and private draft category RLS migration; issue #6 updated | Next session verify main, connect authorized QMAPS project and web host before production deployment

2026-10-16 | ChatGPT | main | code delivered, DB migration pending | Restrict read of categories attached to inactive business drafts to owner/admin while retaining active-business public search | CI then test anon/owner/admin RLS on authorized QMAPS project, apply only after backup

2026-10-16 | ChatGPT | main | done in code, CI pending | Reject out-of-order search results and expose real errors/loading in AddBusiness; block rapid double inserts and handle unexpected write failures | Confirm CI, verify live directory search and claim flow with real users

2026-10-16 | ChatGPT | main | done in code, CI pending | Persist edited recovered merchant drafts to owned inactive business; reconcile added/removed category links and verify exact persisted selection | Confirm GitHub CI and test against correct QMAPS Supabase project when access available

2026-10-15 | ChatGPT | main | done in code; latest CI pending | Isolated auth roles on account changes, repaired workflow YAML and validated it in CI, gated manual SSH deploy and removed fake Montréal/photo defaults; updated canonical handoff | Verify latest GitHub CI; production blocked by QMAPS Supabase and verified host

2026-10-15 | ChatGPT | main | code ready, CI pending | Replaced unsaved CTA promotion editor with honest prelaunch notice, removed imaginary pricing and coupons; linked available business contact and sponsored campaigns | Validate CI, leave actual CTA publishing backend on task queue

2026-10-15 | ChatGPT | main | code ready, CI pending | Removed fake Guest Manager lead-success toast, ungrounded network volume, plans and fabricated testimonial; replaced with explicit unlaunched-service state and real support contact route | Verify CI, implement booking backend only after authorized product/spec/access

2026-10-15 | ChatGPT | main | code ready, CI pending | Replaced inert support search and FAQ buttons with accent-insensitive filtering, accessible answers and real help links; contact route clarifies email draft is not automatic delivery | Verify CI and production links

2026-10-15 | ChatGPT | main | code ready, CI pending | Enforced successful GitHub push CI on manual QMAPS SSH deployment, restricted remote web root, and added workflow contract checks | Verify CI and remain opted out until real QMAPS host access

2026-10-15 | ChatGPT | main | code complete, CI pending | Corrected nonexistent merchant review link, redirected account/legal/support to existing routes, enabled dashboard deep link, removed fake planning shortcut | Validate CI and production navigation

2026-10-15 | ChatGPT | main | repair, CI pending | Replaced incompatible React Testing Library tests with Vitest contract assertions; missing @testing-library/dom peer in frozen Bun lock blocked typecheck, preserved concurrent role-auth fixes | Verify CI and run actual browser/E2E tests when environment/dependencies are available

2026-10-15 | ChatGPT | main | code ready, CI pending | Scoped auth roles to current session, dropped delayed permissions on account switches, blocked role-sync failure in merchant routes/onboarding with retry | Validate new CI and QMAPS production authorization

2026-10-15 | ChatGPT | main | code ready, CI pending | Hardened cross-business Stripe subscription fetch race and failure state, removed false $0 balance and fabricated due date, blocked checkout during errors | Run CI, test real Stripe and subscriptions when QMAPS backend accessible

2026-10-15 | ChatGPT | main | implemented, CI pending | Removed invented merchant review recommendation claims and dead buttons; real empty state links to business editor; tested reply action in React | Verify CI, continue identity-safe billing

2026-10-14 | ChatGPT | main | handoff snapshot, current CI pending | Updated canonical 5 status/handoff files with last code SHA, green CI evidence, exact Supabase/hosting blockers and next actionable steps | Check latest CI on main, resume issue #6 after authorized QMAPS project and host access

2026-10-14 | ChatGPT | main | code ready, CI pending | Ensured resumed merchant draft entitlement is verified before setting is_active true, preventing user role failures from appearing as successful publication | Run CI, test real entitlement policy

2026-10-14 | ChatGPT | main | code ready, CI pending | Made merchant onboarding resumable after interrupted draft and checked category writes/RLS before publication | Validate CI, verify resume and category failure scenarios against real QMAPS DB

2026-10-14 | ChatGPT | main | code ready, CI pending | Fixed merchant review fetch silent failures/infinite loading, added retry and barred previous business reviews from overview | Validate CI and two-business review loading

2026-10-14 | ChatGPT | main | code ready, CI pending | Prevented stale sponsored-campaign results from crossing merchant selection; added explicit Supabase read errors and retry to optimization page | Validate CI and test live campaigns switching

2026-10-14 | ChatGPT | main | code ready, CI pending | Replaced simulated merchant ad optimization with real owned-business sponsored campaign counts/statuses and links to live workflows | Validate CI and review campaign data access in QMAPS production

2026-10-14 | ChatGPT | main | code ready, CI pending | Propagated owner-validated selected business to merchant inbox/messages, menu, optimization, services and sponsored campaign pages | Verify CI and multi-merchant production QA

2026-10-14 | ChatGPT | main | code ready, CI pending | Extended user-scoped selected business across merchant photos, company info, menu, ads, billing/checkout, home, marketplace and analytics, verified against owned rows | Validate CI and end-to-end switching across two businesses

2026-10-14 | ChatGPT | main | code ready, Supabase deployment blocked | Added INSERT+UPDATE guards for hidden-review moderation fields, spoofed reaction counters, and review author/business reassignment | Validate CI, then apply SQL only in QMAPS and exercise live RLS negative tests

2026-10-14 | ChatGPT | main | code ready, QMAPS DB access blocked | Added admin/service-only INSERT+UPDATE guards against forged verified-owner flags and rating aggregates; regression coverage | Verify CI then apply SQL on QMAPS project only

2026-10-14 | ChatGPT | main | documentation updated | Latest code SHA 23aa06e4 CI green including typecheck; recorded P0 external deployment issue #6 and updated 5 standard handoff files | Continue from exact GitHub main SHA; unblock real Supabase QMAPS and host/DNS evidence

2026-10-14 | ChatGPT | main | code ready, typecheck CI pending | Added explicit tsc noEmit typecheck to GitHub CI and package scripts | Resolve any TypeScript errors found by latest CI

2026-10-14 | ChatGPT | main | code ready, CI pending | Made real business city mandatory in AddBusiness to prevent erroneous Montreal fallback; clarified owner choice | Review CI and production mapping

2026-10-14 | ChatGPT | main | done in code, CI pending | Added working review rating filter, text expansion and photo navigation; removed false author counts and inactive check-in control | Review CI and mobile UX, continue production tasks

2026-10-14 | ChatGPT | main | done in code, verification pending | Kept merchant onboarding drafts inactive until explicit successful owner-scoped publish; added tests | Check CI and real Supabase RLS before launch

2026-10-14 | ChatGPT | main | code ready, DB migration pending | Fixed merchant onboarding is_claimed mismatch with RLS, prepared nullable coordinates/removed fake Montreal defaults, typed nullable fields | CI then deploy SQL only to the confirmed QMAPS Supabase project

2026-10-14 | ChatGPT | main | code ready, verification pending | Removed fake merchant business auto-insert, wired new listings to real AddBusiness form and merchant return route | Validate CI, continue production integration

2026-10-14 | ChatGPT | main | done in code, CI pending | Removed fake merchant hours/discounts/badges and inactive buttons, used actual hours and phone/photo actions | Validate CI and mobile UI; continue production readiness

2026-10-14 | ChatGPT | main | code ready, deploy opt-in remains off | Added exact SHA publishing verification and stale-CI deployment rejection with contract tests | Check CI, activate only after confirmed hosting/DNS/SSH secrets

2026-10-14 | ChatGPT | main | code ready, migration pending | Prevent review/TAKATAK spoofing on INSERT and foreign owner assignment; hide stale tenant reviews before next render | Validate CI, apply new SQL only on correct QMAPS Supabase project

2026-10-14 | ChatGPT | main | done in code, verification pending | Added multi-business merchant selection, stale review protection, unit tests, five canonical status/handoff docs | Validate CI on latest SHA and continue with Supabase and hosting readiness

2026-10-14 | ChatGPT | main | done | Extended TAKATAK CI to run Deno TypeScript check of verified merchant reply Edge Function | Confirm checks pass before a live Supabase Edge deployment

2026-10-14 | ChatGPT | main | done | Fixed reply text normalization and merchant dashboard branding from FLEXS to QMAPS | Verify GitHub CI and production Edge deployment prerequisites

2026-10-14 | ChatGPT | main | code ready, deployment pending | Added verified JWT merchant-review reply endpoint and reply UI; SQL guards prevent authors faking replies and merchants hijacking TAKATAK workspaces | Run database migration in QMAPS environment then deploy merchant-reply-review and manually verify customer isolation

2026-10-14 | ChatGPT | main | done | Locked QMAPS SSH deploy to enabled opt-in + main/CI success + qmaps.ca HTTPS and hardened trailing-dot origin validation | Verify CI and deploy only after host and secrets are confirmed

2026-10-14 | ChatGPT | main | done | Hardened Stripe Checkout and Billing Portal redirect origins using a server-controlled HTTPS allowlist plus unit tests | Add verified legacy/staging domains in Edge Function secrets only if needed, confirm payments in a real environment

2026-10-14 | ChatGPT | main | done (code only) | Updated qmaps.ca SEO/sitemap, repository README and GitHub-to-SSH deployment workflow with opt-in gate | Verify real hosting, supply secrets, activate deployment, check production end-to-end

2026-10-14 | ChatGPT | main (merge PR #2) | done | Added HMAC-authenticated TAKATAK candidate lookup; fails closed when query bounds are reached; addressed Deno BufferSource type error | Configure server-only secrets, deploy function, and verify signed requests before declaring production-ready

2026-10-14 | ChatGPT | main (merge PR #4 + #3) | done | Integrated green-CI typing fixes, TAKATAK workspace link, and merchant review replies while retaining PR #5 security cleanup | Database migration and integration secrets remain deployment prerequisites
2026-10-11 | cursor | cursor/qmaps-takatak-bridge → PR #4 | done (merged into main) | TAKATAK workspace association and owner reply API with reviewed changes | Apply database migration separately after deployment readiness
2026-10-11 | cursor | cursor/qmaps-lint-explicit-any → PR #3 | done (included via PR #4) | Replace explicit anys, fix lint and go/no-go script | Watch GitHub CI on main
2026-10-14 | ChatGPT | chore/continuation-security-handoff → PR #5 | done (merged into main) | Added `.agent/CONTINUATION.md` handoff and removed committed `.env` without reading it | Codex runs full checks, reviews secret rotation, then merge if safe
2026-10-09 | Lovable | managed workspace → no PR | done | Added 6 more visual option boards (search+map, onboarding, city page, mobile screens, notifications, about page), boards 16-21 in Files; no code changes | Owner picks favorites; no publishing
2026-10-09 | Lovable | managed workspace → no PR | done | Added 6 more visual option boards (dark mode, editorial categories, dark business page, profile, winter hero, light merchant portal), boards 10-15 in Files; no code changes | Owner picks favorites; no publishing
2026-10-09 | Lovable | managed workspace → no PR | done | Delivered 12 QMaps visual concepts across 3 image boards; no application code changes | Owner can select visual directions; no publishing
- 2026-10-08 | claude (owner setup) | default branch | done | Added the work log rule, this log and the stop reminder | every agent follows AGENTS.md › Work log rule

2026-11-21 | Codex — ChatGPT Work | ticket 17 · avis et réponses | Comptes, console, favoris et publications de l’API indépendante vérifiés en production. Ajout des avis et réponses des propriétaires au nouvel espace, avec test de la séparation des identités, des modifications et du retrait. La modération et les boutiques restent suivies dans le ticket de lancement.


2026-12-14 | ChatGPT — fleet supervisor pass 18:49–18:51 EST | codex/qmaps-owner-reviews-backup-proof-20261213 / PR #450 | NO-GO — public API route still stale | Fresh read-only public probe rerun #49413175576 (attempt 2; log 23:50:31 UTC): Web manifests qmaps.ca + www.qmaps.ca = 81c40de5d8fba94d473da1023dae3329a93d195d (2/2); API release endpoints across qmaps.ca, www.qmaps.ca, qmaps.takatak.ca and api.qmaps.ca = 8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396 (4/4); health, directory and selected page/assets checks pass; anonymous owner-reviews returns HTTP 404 application/json on all four origins instead of required HTTP 401 JSON. Probe intentionally fails the route gate. GitHub main remains f1e50b93e54a03ca44bc07d1c3faf3718fade740. Exact-head CI: main push runs #49060069379 (CI), #49060069435 (PostgreSQL/API), #49060069419 (merchant/guest) = 3/3 workflows, 5/5 jobs SUCCESS; PR #450 HEAD 482dd3e1128e6d129ba4c7fd789b0aa4b3f7619e runs #49413783491 (CI), #49413783374 (PostgreSQL/API), #49413783346 (merchant/guest) = 3/3 workflows, 5/5 jobs SUCCESS; PR #453 HEAD 41f5636922d525777e97a6d62fa124f63f125d1d runs #49296063680 (CI), #49296063592 (PostgreSQL/API), #49296063541 (merchant/guest) = 3/3 workflows, 5/5 jobs SUCCESS. Coolify GET-only run #49413772941 on PR #450 HEAD: DNS A lookup 1 record each for coolify.takatak.ca, qmaps.ca and api.qmaps.ca; /api/v1/health HTTP 200; unauthenticated GET project, environment and application each HTTP 401; coolify_existing_api_token_available=false; existing_merchant_qa_sessions_available=false. No authenticated resource metadata obtained. Google Drive recheck: DISABLED_BY_ADMIN, installation_policy NOT_AVAILABLE, installed=false; app-permission status not_installed, no Drive connector available. No token/session/account created. No merge, redeploy, production SQL, migration, secret read/change, purchase, reset, login/logout, email or external send. Next priority: make an already-authenticated originating Coolify session or existing authorized token accessible, and restore Drive availability administratively; keep API route gate NO-GO until the correct API release serves the handler and all four origins return the expected 401 JSON.


2026-12-14 | ChatGPT — fleet supervisor pass 19:45–19:57 EST | codex/qmaps-owner-reviews-backup-proof-20261213 / PR #450 | NO-GO — fresh public probe still fails owner-reviews | Exact-head CI on PR #450 HEAD e9d121b09dcffcc92dddb63ef5837666215a45f6 is now terminal-green: CI run #49423472277 lint-test-build SUCCESS; PostgreSQL/API #49423472128 standalone + upgrade-rollback SUCCESS; merchant/guest #49423472062 verify + full-stack SUCCESS = 3/3 workflows, 5/5 jobs. PR #453 still OPEN/DRAFT/unmerged at 41f5636922d525777e97a6d62fa124f63f125d1d. Fresh public read-only retry attempt for run #49423468390, runner timestamp 2026-12-15 00:56:58 UTC (2026-12-14 19:56:58 EST), checked Web manifests qmaps.ca + www.qmaps.ca 2/2 = 81c40de5d8fba94d473da1023dae3329a93d195d; API releases qmaps.ca, www.qmaps.ca, qmaps.takatak.ca and api.qmaps.ca 4/4 = 8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396. Health, directory/me and selected directory results pass; anonymous owner-reviews returns HTTP 404 application/json on all four origins rather than expected HTTP 401 JSON. Web pages/assets sampled pass. Probe fails at owner-review gate. Fresh compare: main = f1e50b93e54a03ca44bc07d1c3faf3718fade740; API LIVE base = 8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396; GitHub compare reports main ahead_by 275, behind_by 0. Coolify latest available GET-only run #49423468469 (runner 2026-12-14 23:51:38 UTC / 18:51:38 EST) had DNS A=1 each for coolify.takatak.ca, qmaps.ca, api.qmaps.ca, TLS/connect success, /api/v1/health HTTP 200, anonymous project/environment/application GET each HTTP 401, no pre-existing Coolify API token, no pre-existing merchant QA sessions. Browser tab access was retried at 19:56 EST; exact error: "Browser access requires the originating browser context. Open ChatGPT in the browser with the connected extension and try again." No authenticated Coolify context could be inspected; no login or token/session creation. Google Drive rediscovery remains DISABLED_BY_ADMIN / NOT_AVAILABLE / installed=false; permission status not_installed. No Drive content available. PR #450 remains OPEN/DRAFT at e9d121b; PR #453 remains OPEN/DRAFT at 41f56369. No merge, redeploy, migration, production SQL, secrets read/changed, purchase, reset, email or external send. Next priority: owner/admin supplies an already-authenticated originating Coolify browser context or an already-existing approved token; administrator restores Drive availability. Then inspect existing QMAPS Compose/volume/schema registry read-only and prove backup SHA/TOC + isolated restore before any production change. Keep NO-GO until API converges and owner-reviews is 401 JSON on all four origins.

2026-12-14 | ChatGPT / TAKATAK | codex/qmaps-map-accuracy-ux-20261214 → PR #454 | CI exact-head 5/5 SUCCESS; revue cartographie/données/UX sans second défaut | distinguer les fiches de démonstration des fiches non géolocalisées et vérifier l’intégrité du fond Québec | revue propriétaire de la PR; garder fusion et déploiement sous contrôle opérateur

2026-12-13 | ChatGPT | codex/qmaps-native-privacy-links-20261213 → PR #451 | PR #451 — CI 4/4 PASS (code SHA 43a33ec; WORKLOG-only commit after) | lien privacy Android/iOS + test contrat HTTPS exact | revue propriétaire; ne pas fusionner/déployer sans autorisation
