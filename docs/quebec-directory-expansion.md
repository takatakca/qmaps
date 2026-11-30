# Agrandir l’annuaire QMAPS au Québec

## État en production

Le cliché FLEXS du 27 novembre 2026 est déjà publié. Le contrôle invité du 30 novembre a vérifié **155 634 identités FLEXS**, sans identité manquante, supplémentaire ni dupliquée. Les 112 601 fiches du lot ouvert incluent les 15 fiches pilotes. Les 43 033 autres sont sous ODbL. Les 36 autres fiches QMAPS sont restées visibles. [Preuve de parité](https://github.com/takatakca/qmaps/issues/17#issuecomment-7276695589)

Le vrai ZIP ODbL et son empreinte ont été confirmés sur les deux domaines avant l’activation. **Ne pas rejouer le pilote ni l’import de ce cliché.** Les procédures ci-dessous restent les références pour un prochain lot autorisé ou un retrait ciblé. [Preuve du pilote et du téléchargement](https://github.com/takatakca/qmaps/issues/17#issuecomment-7272317353)

## Catalogue source

Le catalogue provincial existant a été constitué pour FLEXS et conservé dans sa base ALKAO. Les PR [Montréal #12](https://github.com/takatakca/flexsca/pull/12), [sources provinciales #13](https://github.com/takatakca/flexsca/pull/13) et [OpenStreetMap #14](https://github.com/takatakca/flexsca/pull/14) retracent les étapes. Ce catalogue n’était pas celui de QMAPS. FLEXS a une règle de retrait et exclut les lignes non publiques. [Sources et règles FLEXS](https://github.com/takatakca/flexsca/blob/main/docs/DIRECTORY.md)

L’extraction publique du 27 novembre 2026 contient 155 634 fiches du Québec, soit 112 601 CC BY/CC0 et 43 033 ODbL. Les comptes exacts par source correspondent à ceux du catalogue public. Aucun UUID ni couple source/référence en double. Le rapprochement nom et ville dans PostgreSQL signale 2 156 groupes à examiner, sans les fusionner.

La projection transférable contient le nom, la municipalité, la région lorsque fournie, l’activité, l’identifiant de référence et la provenance. Elle ne contient ni coordonnées, ni adresse de rue, ni téléphone, ni courriel, ni comptes, ni justificatifs de revendication. Une fiche de base issue de cette projection ne doit pas devenir une fiche vérifiée ou signalée « ouverte maintenant ». Une entreprise peut apparaître plusieurs fois si elle a plusieurs établissements distincts.

## Sources exploitables et limites

| Source | Usage prévu |
| --- | --- |
| RBQ, OPC, SIT Québec, commerces et établissements alimentaires de Montréal déjà assemblés par FLEXS | CC BY 4.0. Conserver le crédit de chaque jeu d’origine. Ne pas copier les droits associés aux revendications. |
| Entreprendre Sherbrooke via FLEXS | CC0 1.0. Conserver le crédit de provenance. C’est une couverture locale, pas un registre exhaustif. |
| OpenStreetMap via FLEXS | ODbL 1.0. Garder l’extrait distinct, attribuer les contributeurs et assurer l’accès à la base dérivée ODbL avant republication. [Licence OSM](https://www.openstreetmap.org/copyright/fr) |
| Permis d’alcool de la RACJ | CC BY 4.0. Premier complément ciblé pour repérer des établissements de restauration dans les 17 régions. Un permis n’indique pas que l’établissement est ouvert au moment de la recherche. [Données Québec](https://www.donneesquebec.ca/recherche/dataset/racj-alcool-detaillant) |
| Overture Places | Complément pour les établissements absents des jeux sectoriels. Garder le millésime, les crédits par source et le statut fourni. Filtrer par activité, province et qualité plutôt que publier les points bruts. [Places](https://docs.overturemaps.org/guides/places/) · [Attribution](https://docs.overturemaps.org/attribution/) |
| Registraire des entreprises du Québec | L’export du REQ est CC BY-NC-SA 4.0. Ne pas l’utiliser dans cet annuaire commercial sans autorisation distincte. [Licence du jeu](https://www.donneesquebec.ca/recherche/fr/dataset/registre-des-entreprises) |

Avant d’activer la cohorte OSM, l’opérateur doit fournir et vérifier un lien public vers la base dérivée sous ODbL. Les liens d’attribution et de licence sur les fiches ne remplacent pas ce lien de téléchargement.

411.ca, Pages Jaunes, Canada411 et Yelp ne servent pas de flux d’import libre. Les conditions de 411.ca et de Pages Jaunes encadrent ou interdisent l’extraction et la redistribution commerciale. Yelp offre des intégrations sous licence. L’API Places ordinaire limite la conservation de son contenu à 24 heures. Aucune licence réutilisable pour les listes de RestoMontréal n’a été confirmée. Ces annuaires restent de bonnes références pour les fonctionnalités QMAPS, par exemple les fiches, les catégories, la carte et la revendication. Ne pas reprendre leurs avis, photos ou descriptions sans droits. [411.ca](https://411.ca/terms-and-conditions) · [Pages Jaunes et Canada411](https://solutions.yp.ca/terms-of-use) · [Yelp Canada](https://terms.yelp.com/tos/en_ca/20260101_en_ca/) · [Yelp Places](https://docs.developer.yelp.com/docs/places-faq) · [RestoMontréal](https://www.restomontreal.ca/contact/?lang=fr)

## Dépôt privé des clichés FLEXS

L’extraction doit venir de la projection publique FLEXS, ne contenir que les fiches `listed` ou `claimed` du Québec, et être séparée en deux fichiers. Les lignes marquées `claimed` ne transfèrent aucun compte ni statut de revendication à QMAPS. Le format CSV strict est le suivant.

```text
id,source,source_ref,name,other_name,city,region,province,trade,category_slug,status
```

Avant le chargement, vérifier hors ligne les deux fichiers du même cliché par leurs empreintes, leurs sources et leurs identifiants uniques.

```sh
python3 -B scripts/verify_flexs_parity.py /chemin/flexs-basic-snapshot.json
```

Pour contrôler la parité après publication, fournir également `--published /chemin/qmaps-flexs-public.csv`. Ce CSV contient uniquement les colonnes `id,source,source_ref` et les fiches FLEXS visibles en invité dans QMAPS, sans les fiches d’origine QMAPS ou ON2GO. Le contrôle compare les trois champs ensemble, et distingue les entrées manquantes et supplémentaires. « Cliché source vérifié » ne signifie pas que ce CSV a été comparé, ni que les fiches sont visibles en production.

Sur une base PostgreSQL QMAPS autorisée, employer le client local sous le rôle opérateur et sélectionner la base par sa connexion habituelle. Vérifier d’abord une sauvegarde si l’opération se fait dans le cluster de production. [Sauvegarde et récupération](../server/README.md#sauvegarde-et-récupération)

```sh
sh server/db/imports/stage-flexs-directory.sh open /chemin/flexs-basic-cc.csv
sh server/db/imports/stage-flexs-directory.sh odbl /chemin/flexs-basic-osm-odbl.csv
```

Le script charge par `COPY` dans une transaction. L’entête exact, les licences, la province, les doublons de référence et les changements d’identité sont vérifiés. Le fichier `open` doit contenir les six sources attendues `rbq`, `mtl_food`, `mtl_shops`, `opc`, `sit` et `shb`. Le fichier `odbl` reste distinct et contient uniquement `osm`. Une source attendue absente fait refuser le fichier entier. Le reçu privé `qmaps_ops.flexs_directory_snapshots` est mis à jour dans la même transaction que les lignes de `qmaps_ops.flexs_directory_stage`, avec un horodatage identique et les comptes par source. Les rôles web et API n’ont accès ni aux données ni aux reçus.

La présence des sources ne prouve pas que l’export contient toutes leurs fiches. Comparer les comptes par source et l’empreinte du fichier avec le manifeste d’export. Le reçu indique le chargement QMAPS, pas l’âge du registre d’origine. Conserver les lignes omises en privé et lire leur compte par source à la fin du chargement. Examiner ces omissions, notamment les demandes de retrait. Aucun chargement ne crée ou ne retire automatiquement des fiches publiques, comptes ou revendications. Les collisions nom et ville sont signalées, pas fusionnées automatiquement.

Le test SQL peut être joué dans une base QMAPS jetable nommée `qmaps_flexs_stage_test` avec `sh server/test/flexs-directory-stage.sh`.

Le dépôt complet a été testé sur PostgreSQL jetable. Les 155 634 fiches ont été chargées en privé, avec zéro accès pour les trois rôles applicatifs et aucun changement du catalogue public. Une simulation de publication dans la même base jetable indique que la recherche sans filtre ferait 623 requêtes de 250 fiches avant affichage. La première réponse locale comptait 127 457 octets. Ce n’est pas une mesure de performance de production.

## Préparer un premier lot de restaurants montréalais

Utiliser un cliché complet et récent du fichier ouvert FLEXS. En base de recette, charger le cliché avec la commande de dépôt ci-dessus, puis générer le rapport avec le même rôle opérateur. La requête est en lecture seule et ne publie ni ne modifie aucune fiche. Ne pas commiter le rapport nominatif.

```sh
psql -X -Atq -v ON_ERROR_STOP=1 \
  -f server/db/imports/preview-flexs-montreal-restaurants.sql > montreal-restaurants-a-verifier.json
```

Le rapport couvre la source `mtl_food` du dernier reçu ouvert, à la ville de Montréal et à l’activité FLEXS « Restaurant ». Il donne les comptes par source du reçu, les comptes par motif, le crédit et jusqu’à 24 références stables. L’aperçu et la première activation s’arrêtent si le reçu ouvert est absent ou si ses comptes diffèrent des lignes chargées. Pour une base déjà préparée avant cette vérification, recharger un cliché ouvert complet et récent plutôt que d’inférer un reçu à partir d’anciennes lignes.

Le rapport écarte les références non numériques, les noms sans lettres, les identifiants ou noms déjà présents dans QMAPS et les collisions de noms ou d’alias dans le même cliché ouvert. La comparaison de nom ignore les accents et la ponctuation et recherche aussi dans les arrondissements de Montréal. Elle signale des chevauchements possibles sans les fusionner. Les données ODbL et les lignes omises du dernier cliché ne participent pas au lot ni à la comparaison entre sources. Les fiches QMAPS existantes, même inactives, restent protégées contre les collisions.

L’activité FLEXS « Restaurant » regroupe plusieurs types municipaux, dont les camions-cuisines et les cantines mobiles. Pour ce premier lot, retrouver la référence `source_ref` dans le champ `business_id` du registre municipal. Retenir le type exact `Restaurant`, une ligne au statut municipal `Ouvert`, un nom qui concorde et une adresse de rue exploitable à Montréal. Examiner les adresses partagées, changements de noms et chevauchements avec QMAPS et ON2GO avant publication. Les informations municipales peuvent avoir du retard. Le statut administratif `Ouvert` ne confirme ni les heures d’ouverture ni le propriétaire. [Registre et licence CC BY 4.0](https://www.donneesquebec.ca/recherche/dataset/vmtl-etablissements-alimentaires)

Pour les futures fiches publiques, afficher le crédit de la Ville de Montréal, la référence et la licence. Mentionner la sélection et l’adaptation FLEXS/QMAPS. Laisser vides les heures, le téléphone et les coordonnées non corroborés. Ne proposer ni statut vérifié, ni revendication sans parcours de reprise. Conserver un manifeste des identifiants exacts du lot. En cas de retrait, désactiver seulement les fiches concernées après vérification des modifications ou revendications, sans supprimer en cascade les avis, favoris ou médias.

### Activer ou retirer le lot après la recette

Valider d’abord sur une base jetable. L’aperçu et le manifeste de revue ne déclenchent aucun import. Seul l’opérateur PostgreSQL autorisé peut exécuter ces commandes. Avant toute publication sur la base QMAPS publique, vérifier le déploiement de la recherche paginée et l’affichage du crédit sur une fiche de recette, confirmer une sauvegarde, et revérifier les références municipales du petit lot.

```sh
sh server/db/imports/run-flexs-montreal-pilot.sh publish mtl-2026-11-27-v1 /chemin/lot-pilote-confirme.csv
sh server/db/imports/run-flexs-montreal-pilot.sh withdraw mtl-2026-11-27-v1 /chemin/lot-pilote-confirme.csv
```

Le fichier de revue fournit de 1 à 24 lignes CC BY 4.0 corroborées. L’en-tête exact et les champs sont `id_qmaps_propose,reference_municipale,nom,adresse_publique,ville,province,categorie_qmaps,source,licence`. Les quatre derniers champs utilisent `QC`, `restaurants`, `Ville de Montréal — Établissements alimentaires` et `CC BY 4.0`, et la ville est `Montréal`. Ce fichier reste hors Git. L’adresse vient du rapprochement municipal, pas du cliché FLEXS. Une référence absente du dernier cliché, un chevauchement avec une fiche QMAPS existante même inactive, ou un conflit de nom, d’alias ou d’adresse empêche l’activation du lot entier.

Vérifier le code de sortie et le JSON de l’opération. Le reçu privé du lot enregistre les identifiants exacts. Il faut réutiliser le même contenu pour le retrait, sous le même identifiant de lot. Le retrait fonctionne même si le reçu de préparation a changé ou n’existe plus. Une nouvelle exécution après retrait ne rend pas les fiches visibles. Le retrait désactive les fiches intactes et conserve les fiches modifiées, revendiquées ou en cours de revendication pour examen. Les avis, favoris et médias restent en base, et les compteurs dérivés des avis ne bloquent pas le retrait. Les fiches activées ne contiennent ni horaires, ni coordonnées, ni information de propriété supposée. Leur détail affiche le crédit municipal et distingue le statut administratif de la source de toute confirmation des horaires ou de l’exploitant actuel.

### Vérifier le lot en lecture seule

Confirmer d’abord le SHA de l’image API et la pagination avec `node scripts/verify-live-routing.mjs --api-sha SHA --directory-pages`. Le contrôle du lot utilise ensuite le même CSV privé que l’opération, sans écrire ni soumettre de formulaire. Avant la première activation, vérifier `absent`. Après activation, vérifier `published`.

```sh
python3 scripts/verify_montreal_pilot.py --batch mtl-2026-11-27-v1 --state absent /chemin/lot-pilote-confirme.csv
python3 scripts/verify_montreal_pilot.py --batch mtl-2026-11-27-v1 --state published /chemin/lot-pilote-confirme.csv
```

La commande contrôle en invité les résultats paginés « Montréal · Restaurants » et chaque détail sur `qmaps.ca` et `www.qmaps.ca`. Elle échoue si la pagination est indisponible ou incomplète, s’il y a un doublon, une fiche supplémentaire du lot ou un crédit divergent. Le résumé ne contient pas les noms ni les adresses. Ouvrir aussi une des fiches publiées dans le navigateur pour vérifier le rendu du crédit et du lien de licence. Après retrait, `absent` confirme une disparition complète seulement. Si le reçu indique des fiches préservées, contrôler leur état séparément et ne pas annoncer le retrait de tout le lot.

Le contrôle `published` exige par défaut deux coordonnées explicitement nulles. Pour vérifier le pilote **seulement après l’application réussie des épingles attestées sur toutes ses fiches**, fournir le CSV montréalais `mtl_food` utilisé pour l’application et la même empreinte SHA-256 consignée dans son reçu privé.

```sh
python3 scripts/verify_montreal_pilot.py --batch mtl-2026-11-27-v1 --state published \
  --verified-pins /chemin/epingles-montreal-confirmees.csv --verified-pins-sha256 "$PINS_SHA256" \
  /chemin/lot-pilote-confirme.csv
```

Cette option refuse une empreinte différente ou un CSV qui ne contient pas chaque couple UUID et référence municipale du pilote. Elle exige les coordonnées numériques exactes dans la recherche et sur chaque fiche, sur les deux domaines. Les autres contrôles du pilote restent en vigueur. Après un retrait complet des épingles sans retrait des fiches, reprendre le contrôle `published` sans ces options. Les options ne s’appliquent jamais à `absent`.

L’opérateur peut relire son reçu privé sans rejouer l’activation ou le retrait.

```sh
psql -X -Atq -v ON_ERROR_STOP=1 -v pilot_batch=mtl-2026-11-27-v1 \
  -f server/db/imports/audit-flexs-montreal-pilot.sql
```

Le rapport opérateur distingue les membres enregistrés, la visibilité actuelle et les totaux du retrait. L’empreinte canonique stockée par PostgreSQL et l’empreinte du fichier CSV brut sont deux preuves différentes.

## Avant publication

1. La [recherche paginée](https://github.com/takatakca/qmaps/pull/81) est déployée et contrôlée sur les deux domaines. Avant chaque activation, refaire le [contrôle API et web](DEPLOYMENT.md#procédure-actuelle--coolify). Vérifier les index avec le vrai volume, l’accès invité et le masquage par compte, puis contrôler le rendu des fiches et des crédits après l’activation.
2. Tester une première cohorte avec un comptage complet et des échantillons de plusieurs régions. Ne pas remplacer les fiches originales QMAPS, ON2GO, avis ou revendications. Associer une référence stable à chaque fiche et éviter de fusionner deux succursales de même nom.
3. Publier les cohortes vérifiées dans PostgreSQL QMAPS. Comparer les comptes par source, confirmer les champs et crédits, et tester la première page et les pages suivantes avant d’élargir. Ne pas annoncer une couverture exhaustive à partir de sources sectorielles.

### Publier le catalogue de base FLEXS

Le lot provincial est indépendant du lot municipal enrichi. Après validation de la pagination, des crédits des sources, de la sauvegarde et des deux fichiers FLEXS, relever le reçu privé de chaque famille avec le rôle opérateur. Comparer ses comptes au manifeste et reprendre son horodatage exact. La publication n’est déclenchée ni par le déploiement, ni par le chargement privé.

Si le lot municipal enrichi de 15 fiches est souhaité, le publier avant le lot provincial. Le lot provincial reconnaîtra ces fiches et préservera leurs adresses. Dans l’ordre inverse, l’outil municipal actuel refusera les UUID déjà présents.

~~~sh
psql -X -c 'select source_family, staged_at, source_counts from qmaps_ops.flexs_directory_snapshots order by source_family'
sh server/db/imports/run-flexs-basic-directory.sh publish open flexs-qc-open-v1 "$OPEN_STAGED_AT"
sh server/db/imports/run-flexs-basic-directory.sh publish odbl flexs-qc-odbl-v1 "$ODBL_STAGED_AT"
~~~

Maintenir l’extrait redistribuable ODbL séparé avec son attribution et sa licence avant de publier cette famille. Chaque opération est transactionnelle. Une fiche QMAPS active portant déjà le même UUID et la même référence de source est comptée comme couverte et reste intacte. Une référence incompatible, inactive ou retirée bloque la famille sans écriture. Les fiches de même nom avec des identités distinctes ne sont pas fusionnées. Les nouvelles fiches ne déduisent ni adresse, ni coordonnées, ni horaires, ni propriété. L’activité et le nom alternatif restent ceux du cliché.

Les catégories RBQ explicites « plomberie » et « travaux électriques » utilisent les catégories QMAPS actives correspondantes. Les autres fiches restent trouvables par nom et municipalité sans catégorie déduite.

Comparer les identités publiques réelles au manifeste d’origine avec le vérificateur de parité. Cet export en lecture seule utilise la visibilité de l’invité et comprend les fiches FLEXS enrichies déjà présentes. Il ne copie ni le nom, ni l’adresse, ni les coordonnées.

~~~sh
umask 077
psql -X -Atq -v ON_ERROR_STOP=1 -f server/db/imports/export-flexs-public-identities.sql > qmaps-flexs-identites.csv
python3 scripts/verify_flexs_parity.py /chemin/flexs-basic-snapshot.json --published qmaps-flexs-identites.csv
~~~

Le retrait vise uniquement les fiches créées par le lot choisi. Il désactive les fiches intactes, préserve celles modifiées ou en cours de revendication et conserve avis, favoris et médias. Il ne nécessite pas le cliché courant et une répétition de la publication ne réactive pas le lot.

~~~sh
sh server/db/imports/run-flexs-basic-directory.sh withdraw open flexs-qc-open-v1
sh server/db/imports/run-flexs-basic-directory.sh withdraw odbl flexs-qc-odbl-v1
~~~

### Ajouter ou retirer des épingles attestées

Cette opération est séparée de la publication du catalogue. Elle ne crée aucune fiche et ne confirme ni les heures ni l’exploitant. Préparer un CSV attesté hors Git à partir des coordonnées officielles de la fiche exacte, avec un reçu qui indique la source, la licence, l’empreinte du fichier officiel et celle du CSV. Vérifier l’identité et le contexte de chaque commerce avant de retenir le point. Ne pas utiliser un centroïde de ville, une adresse approximative ou confidentielle ni les points OpenStreetMap dans cette opération.

L’en-tête exact est `id,source,source_ref,latitude,longitude`. Le format Sherbrooke `flexs_id,source,source_ref,lat,lng` est aussi accepté. L’UUID de la fiche QMAPS doit être l’UUID FLEXS inchangé, sans rapprochement par nom. Sources acceptées : `shb` (CC0 1.0), `mtl_food` et `sit` (CC BY 4.0). L’opérateur compare l’empreinte SHA-256 du CSV à son reçu indépendant et confirme que la fiche est déjà admissible au catalogue public.

~~~sh
sh server/db/imports/run-verified-map-pins.sh preview pins-shb-2026-11-27 /chemin/sherbrooke-pins.csv "$PINS_SHA256"
sh server/db/imports/run-verified-map-pins.sh apply pins-shb-2026-11-27 /chemin/sherbrooke-pins.csv "$PINS_SHA256"
sh server/db/imports/run-verified-map-pins.sh withdraw pins-shb-2026-11-27
~~~

Utiliser d’abord une base jetable. `preview` ne touche que des objets temporaires et retourne les comptes `input`, `eligible` et `skipped`. `apply` recontrôle sous verrou l’identité, la source et la licence, l’état de la fiche, les deux coordonnées vides et l’absence de revendication en attente ou approuvée. Les absences, références ambiguës, fiches déjà revendiquées ou coordonnées existantes même partielles sont laissées intactes. Le résultat `applied` est le nombre effectivement posé. Conserver le reçu privé du lot et vérifier le rendu de plusieurs épingles sur la carte après application. Vérifier avant de publier que l’aperçu et le contrôle des adresses visent le même CSV.

Pour rejouer le test synthétique, initialiser une base QMAPS jetable nommée `qmaps_verified_map_pins_test`, puis lancer `sh server/test/verified-map-pins.sh` avec sa connexion locale.

**Ordre du retour arrière.** Retirer d’abord les épingles, puis le lot provincial de la [PR #80](https://github.com/takatakca/qmaps/pull/80) ou le pilote concerné. Le retrait des épingles utilise seulement son propre reçu et ne retire que les coordonnées qu’il a posées sur une fiche restée intacte et non revendiquée. Les modifications effectuées par un commerçant et les nouvelles revendications restent en place. Si `preserved` est non nul, examiner ces fiches avant tout retrait du catalogue. Un lot d’épingles retiré ne peut pas être réactivé en répétant son CSV.

### Catégorie municipale de restaurant attestée

L’activité FLEXS `Restaurant` ne suffit pas. Elle peut regrouper des commerces de restauration rapide et des vendeurs mobiles. Le registre municipal **Établissements alimentaires** permet un rapprochement exact de la référence numérique, du nom et de la ville. Le premier lot exige le type municipal exact `Restaurant`, le libellé `Montréal` et le statut administratif `Ouvert`. Ce statut ne renseigne pas les heures d’ouverture. Aucun nom ressemblant ni proximité ne suffit. [Source et licence CC BY 4.0](https://donnees.montreal.ca/dataset/etablissements-alimentaires)

La migration PostgreSQL `009-verified-restaurant-categories.sql` ne classe aucune fiche. Elle crée une catégorie d’affichage séparée de `business_categories`. L’API utilise cette relation pour les résultats, les filtres et le détail. Toute catégorie explicite garde la priorité. Une fiche désactivée, revendiquée ou dont l’identité, la provenance ou le nom enregistré a changé perd automatiquement ce classement de source. L’opérateur ne modifie ni la fiche ni ses catégories propres. Le retrait du catalogue continue donc de fonctionner sans retirer le classement au préalable.

Le CSV privé de revue utilise exactement `id,source_ref,reviewed_name_sha256`. La dernière colonne est le SHA-256 du nom littéral FLEXS en UTF-8. Conserver le reçu de préparation indiquant la version, la licence et le SHA-256 du registre officiel et du CSV. Préparer le lot hors ligne avec `scripts/prepare_montreal_verified_categories.py` et les deux empreintes du cliché FLEXS et du fichier municipal revus. Sur l’hébergement QMAPS existant, vérifier le déploiement de la migration et de l’API. Tester d’abord sur une base jetable. Vérifier ensuite le résultat d’aperçu sur le même CSV dont le SHA-256 a été revu, et n’activer que les lignes admissibles.

```sh
sh server/db/imports/run-verified-restaurant-categories.sh preview qc-mtl-restaurants-2026-11-30 /chemin/restaurants-confirmes.csv "$CATALOGUE_RESTAURANT_SHA256"
sh server/db/imports/run-verified-restaurant-categories.sh apply qc-mtl-restaurants-2026-11-30 /chemin/restaurants-confirmes.csv "$CATALOGUE_RESTAURANT_SHA256"
sh server/db/imports/run-verified-restaurant-categories.sh withdraw qc-mtl-restaurants-2026-11-30
```

L’aperçu ne laisse aucune donnée durable. L’application recontrôle le nom, la provenance, la visibilité, les catégories existantes et les revendications sous verrou. Vérifier la catégorie `restaurants` dans la recherche et sur quelques fiches exactes, sur les deux domaines. Le retrait n’enlève que les liens d’affichage du lot et n’a aucun effet sur la fiche, ses avis ou la classification du commerçant. Rejouer un lot retiré ne le réactive pas.
