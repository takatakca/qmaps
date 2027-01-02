# Registre des migrations et sauvegarde — procédure opérateur

Cette procédure audite le registre réel `qmaps_private.schema_migrations`,
vérifie une sauvegarde par restauration sur une base temporaire, puis applique
les migrations manquantes de la révision candidate approuvée.

## Restauration des protections liées au titulaire

`verify-backup.sh` vérifie sur la source et sur la copie restaurée chaque
déclencheur requis par les migrations 074 et 075 déjà inscrites au registre.
L’erreur `Missing or inactive ownership trigger` signale une protection absente,
associée à une autre fonction ou inactive pour les écritures ordinaires.
Une source et une copie présentant toutes deux ce défaut échouent aussi.
Les versions antérieures restent vérifiables avant leur mise à niveau.

Le contrôle compare les événements et conditions des déclencheurs, leurs
fonctions et les droits associés. Il compare aussi les notes moyennes et
les compteurs des fiches gérées ou avec avis, les droits sur les colonnes
de la galerie, chaque choix de couverture et la photo sélectionnée.
PostgreSQL calcule l’empreinte de cette photo sans exporter ses octets
dans le journal. Cette comparaison des couvertures ne vérifie pas le
contenu des autres images de la galerie.

## Avis et attribution de la fiche (075)

Après vérification de la sauvegarde, appliquer `075-review-attribution.sql` après la 074
et avant de démarrer la nouvelle API. Le déclencheur `qmaps_check_review_attribution`
attend la décision sur la fiche avant l’insertion ou la modification par l’API.
Si l’auteur devient titulaire, le serveur refuse l’avis avec le statut 403.
Une annulation de la transaction laisse le client publier normalement.

La migration conserve les avis existants et les notes agrégées. Le client peut
toujours retirer son propre avis. Les réponses du commerce et la modération
restent indépendantes. Les deux routes de santé de la nouvelle API renvoient 503
si le déclencheur manque ou si les écritures ordinaires ne le déclenchent plus.

En cas de retour à l’image précédente, conserver le schéma migré. L’ancienne API
refuse aussi l’écriture en attente avec le statut 403 et un message générique.

## Transfert de gestion et migration 074

Après la sauvegarde vérifiée, appliquer `074-gallery-cover-ownership.sql` avant le démarrage
de l’API candidate. La migration retire les associations de couverture dont la photo
n’appartient pas au titulaire de la même fiche. Elle conserve les images, les signalements
et les choix valides, y compris ceux des fiches inactives.

Un changement de titulaire retire la couverture dans la transaction de transfert.
Le choix reste intact si la demande est refusée, si la transaction est annulée
ou si le titulaire reste le même. Même si la gestion revient au premier titulaire, il doit choisir à nouveau sa photo.
Un choix en attente du transfert est vérifié sous verrou et renvoie 403 si la photo
n’appartient plus au titulaire. Relire alors la galerie sans renvoyer le choix.

Les deux routes de santé de la nouvelle API répondent 503 si l’un des déclencheurs
`qmaps_clear_transferred_cover` ou `qmaps_check_cover_owner` est absent ou désactivé
pour les écritures ordinaires. En cas de retour à l’ancienne image de l’API, conserver
le schéma migré. Cette image lit directement l’association en base. Un retour à l’image
précédente ne rétablit pas les associations périmées retirées par la migration.

## Rattachement du retrait au dépôt et migration 073

La migration additive `073-claim-withdrawal-submission.sql` permet de relire un retrait avec sa référence de dépôt.
Elle ne modifie ni les demandes ni les reçus existants. En son absence, l’API répond 404 à la lecture
avec `requestId`. La lecture historique sans cette référence reste disponible.

Appliquer la migration 073 avant de lancer cette version de l’API. Si la fonction de lecture liée
est absente ou si le rôle `authenticated` ne peut pas l’exécuter, les deux routes de santé
`/v1/health` et `/v1/browser/health` répondent 503. Après restauration, vérifier leur retour à 200
et relire une paire de reçus connue en recette isolée.

En cas de retour à l’ancienne API, le diagnostic avec les deux références refuse une réponse sans `requestId`.
Voir la [vérification en lecture seule](verification-authentifiee-qmaps.md).

## Première revendication et migration 072

Publier la console compatible puis appliquer `072-place-claim-review-version.sql` avant de lancer la nouvelle API.
La file administrative contient une version opaque par demande. La console transmet `confirmed.reviewVersion`
pour une approbation ou un refus avec ou sans motif. Le serveur compare la version sous verrou avant de décider.
Un changement renvoie 409 et impose une nouvelle lecture et une confirmation explicite.
Une ancienne confirmation booléenne reçoit 400. Actualiser la console sans renvoyer la décision.
Les fonctions antérieures restent disponibles pour le retour à l’ancienne API. Cette API refuse également
une confirmation versionnée. La console retrouve le format historique après relecture de l’ancienne file.

## Décision de transfert et migration 071

La console compatible peut être installée avant l’API. Elle accepte la file des anciennes API sans version.
Appliquer la migration additive `071-owner-transfer-review-version.sql` avant de démarrer la nouvelle API.
Les deux listes renvoient alors `reviewVersion` sur chaque dossier. La console transmet cette valeur
dans `expected.reviewVersion` avec les trois identifiants pour approuver ou refuser.
Une console ancienne qui omet la version reçoit 400 et doit être actualisée.
En cas de changement du dossier sous verrou, le serveur renvoie 409. Relire et confirmer à nouveau.
La fonction de décision de la migration 035 reste disponible pour le retour à l’ancienne API.

## Ce qui est déjà prouvé sans accès opérateur

À chaque exécution de la suite « QMAPS independent PostgreSQL and API » :

- `server/db/apply-upgrades.sh` construit la chaîne complète et tient le
  registre (une ligne par fichier `server/db/upgrades/NNN-*.sql`, sous verrou
  consultatif, reçu inséré dans la transaction de la migration elle-même) ;
- une archive réelle `pg_dump --format=custom` est produite par `backup.sh`,
  contrôlée par `verify-backup.sh` (catalogue, comptes, privilèges **et
  registre restauré identique au registre source**) ;
- `backup-restore-roundtrip.mjs` restaure l'archive dans une base neuve et
  compare les empreintes des parcours synthétiques **et du registre**
  (`migrationRows`, `migrationFingerprint`) au dépôt de la révision exacte ;
- `scripts/audit-migrations-registry.mjs --container <db>` confirme que le
  registre de la pile jetable correspond exactement aux fichiers du dépôt.

Cela prouve le comportement du code et du schéma, pas l'état de la production.

## Checklist opérateur — inspection initiale strictement lecture seule

**Périmètre autorisé pour la prochaine étape : métadonnées Coolify seulement.** Cette checklist prépare les preuves; elle n'autorise pas l'accès au shell PostgreSQL, l'exécution de SQL, un backup/restore, une migration, ni une action de déploiement.

Ressource documentée à retrouver dans la session opérateur déjà authentifiée :
- Projet attendu : QMAPS — identifiant `rpj1fyrwturcdiuh1szfbxzm`.
- Environnement attendu : `migration-pilote` — identifiant `2dwo4skavarhpptxkzb5ypvf`.
- Application attendue : `qmaps-api-postgresql` — identifiant `agq8q02vwtsjautqmkbbg9o5`.
- URL opérateur : `https://coolify.takatak.ca/project/rpj1fyrwturcdiuh1szfbxzm/environment/2dwo4skavarhpptxkzb5ypvf/application/agq8q02vwtsjautqmkbbg9o5`.

### Reçu de l'inspection Coolify (aucun shell / aucune commande)

Consigner, avec heure UTC et captures expurgées :
1. URL et IDs du projet, environnement et application; confirmer que les trois correspondent exactement aux valeurs attendues ci-dessus.
2. Nom affiché, type de ressource, état affiché, dernière mise à jour/déploiement et SHA de source si l'interface l'expose.
3. Référence d'image et digest immuable réellement déployés pour l'API; noter explicitement « non exposé » si le digest n'est pas visible. Ne pas déduire un digest d'un tag.
4. Liste des services Compose réellement attachés à cette ressource; relever les noms exacts et l'état de `qmaps-api-postgresql`, `qmaps-db` et `qmaps-migrate` s'ils existent. Ne pas supposer qu'ils sont présents parce qu'ils figurent dans la documentation.
5. Pour le service de base, métadonnées de volume seulement : type, nom/ID, destination de montage, lecture/écriture et taille/espace libre si l'interface les expose. Ne pas ouvrir ni parcourir le contenu du volume.
6. Référence et digest de l'image de rollback réellement disponible, ou « non exposé/absent »; ne pas présumer qu'un tag historique est récupérable.
7. Source de déploiement, branche, commit, Dockerfile/contexte et commande Compose si visibles sans afficher les valeurs d'environnement.
8. Confirmation écrite que l'opérateur n'a cliqué sur aucune commande Start, Stop, Restart, Redeploy, Rebuild, Migrate, Backup, Restore ou Terminal/Exec.

### Critères d'arrêt immédiat

- Tout écart d'ID projet/environnement/application, nom de service ou volume : arrêter et demander clarification; ne pas sélectionner une ressource ressemblante.
- Toute donnée sensible : ne pas copier les valeurs d'environnement, mots de passe, clés, tokens, URL de connexion ou contenu de secrets dans les notes/captures.
- Ne pas ouvrir le terminal du conteneur, ne pas exécuter `docker exec`, `psql`, `pg_dump`, `pg_restore`, `apply-upgrades.sh`, `backup.sh` ou une commande de migration pendant cette étape.
- Ne pas créer, supprimer, redémarrer, déployer, reconstruire, migrer, sauvegarder, restaurer, faire tourner ou purger quoi que ce soit.

### Étape distincte non autorisée par ce checkpoint

L'identité PostgreSQL réelle et le contenu de `qmaps_private.schema_migrations` ne peuvent être lus qu'après une autorisation explicite distincte d'accès en lecture à la base de production. Cette étape devra alors prouver, sans écriture, le nom de base, rôle de lecture, version PostgreSQL, identité du conteneur/volume et les couples exacts `filename` / `applied_at` du registre. Aucune requête ni aucun accès DB n'est exécuté ou autorisé par la présente checklist.

Une sauvegarde neuve non rotative, son SHA-256/TOC et une restauration isolée exigent une autre autorisation explicite; une migration ou publication exige encore une autorisation séparée. Les preuves de CI jetable et les métadonnées Coolify ne remplacent aucun de ces reçus.

## Audit du registre de production (lecture seule)

Depuis la ressource Compose existante `qmaps-api-postgresql`, relever le SHA
servi par `GET /v1/release` et le SHA complet du candidat approuvé. Le premier
identifie l’API en service. Pour identifier la base active, relever le
conteneur et le volume du service `qmaps-db` dans le projet Compose réel, avec
ses fichiers et ses options habituels.

Dans l’exemple, `QMAPS_CANDIDATE_CHECKOUT` désigne le chemin absolu d’un
checkout propre au commit `QMAPS_APPROVED_API_SHA`. Garder le contexte Compose
de la ressource active pour obtenir l’identifiant de sa base. Le script
candidat compare les fichiers de ce checkout au registre de cette base en
forçant la session PostgreSQL en lecture seule.

```sh
test "$(git -C "$QMAPS_CANDIDATE_CHECKOUT" rev-parse --verify HEAD)" = "$QMAPS_APPROVED_API_SHA" || exit 1
test -z "$(git -C "$QMAPS_CANDIDATE_CHECKOUT" status --porcelain --untracked-files=all)" || exit 1
db=$(docker compose ps -q --no-trunc qmaps-db)
test -n "$db" || exit 1
node "$QMAPS_CANDIDATE_CHECKOUT/scripts/audit-migrations-registry.mjs" --container "$db"
```

Le champ `missing` nomme les migrations du candidat absentes du registre.
Toute entrée `unknown` nécessite une explication avant de poursuivre.
`ok: true` confirme que le registre correspond au jeu candidat. Le script
renvoie `1` pour un écart et `2` si la lecture a échoué.
Les champs `firstApplied` et `lastApplied` sont les bornes chronologiques des
reçus calculées par PostgreSQL, indépendamment de l’ordre des noms de fichiers
et du décalage horaire affiché.

Ne jamais réappliquer une migration déjà inscrite : `apply-upgrades.sh` saute
de lui-même tout fichier présent dans le registre et n'applique que le reste.

## Sauvegarde sans purge et restauration de contrôle

L'instruction du 7 décembre reste en vigueur : pour l'opération de production,
**ne pas utiliser `backup.sh`**, qui supprime les archives au-delà de sept.
Une archive manuelle nommée `qmaps-pre-release-*.dump` à la racine correspond
aussi au motif de purge `qmaps-*.dump` de `backup.sh`. Créer un sous-répertoire
privé unique `pre-release-*` dans le volume existant, en dehors de ce glob.
Vérifier au préalable l'identité du volume, ses permissions, l'espace disponible
et les autres règles de rétention. L'autorisation explicite de sauvegarde reste
obligatoire ; ne pas exécuter cette procédure sur un conteneur alternatif.
Le masque de permissions et la réservation atomique doivent être réalisés
**dans le conteneur**.

```sh
docker exec "$db" sh -eu -c '
  umask 077
  root=/var/backups/qmaps
  test -d "$root" && test -w "$root" || exit 1
  archive_dir=$(mktemp -d "$root/pre-release-$(date -u +%Y%m%dT%H%M%SZ)-XXXXXX")
  archive="$archive_dir/qmaps.dump"
  test ! -e "$archive"
  pg_dump -h /var/run/postgresql -U postgres -d qmaps --format=custom --file="$archive"
  pg_restore --list "$archive" >/dev/null
  sha256sum "$archive"
  wc -c < "$archive"
  printf "archive_path %s\n" "$archive"
'
```

Reporter le chemin exact affiché dans la variable hôte `archive` pour la
restauration ci-dessous ; consigner taille et SHA-256 dans le registre opérateur
protégé. Préserver les archives précédentes et le nouveau répertoire même en
cas d'échec : une archive incomplète n'est pas une sauvegarde valide.
Le sous-répertoire échappe au glob racine documenté, sans garantie concernant
d'autres politiques de rétention. Cette procédure documentaire n'est pas un
reçu de sauvegarde de production.

Exécuter le vérificateur du checkout candidat par son entrée standard. Il
restaure l’archive dans une base temporaire distincte, compare les reçus
`filename` et `applied_at` au registre source et supprime la base temporaire.
La redirection transmet le script local à `sh` sans copier de fichier dans le
conteneur.

```sh
# Empreinte conservée lors de la création, issue du registre opérateur protégé.
docker exec -i "$db" sh -s -- "$archive" "${QMAPS_ARCHIVE_SHA256:?}" \
  < "$QMAPS_CANDIDATE_CHECKOUT/server/db/verify-backup.sh"
```

Pour la preuve de production, exiger à la fois le code de sortie zéro et
`recorded_sha256_verified true`. Une empreinte vide, tronquée ou différente
arrête le contrôle avant toute création de base. Le vérificateur recalcule
le SHA-256 après restauration. Une modification détectée invalide le contrôle.
Ne pas recalculer la valeur attendue depuis le fichier à vérifier. La forme
historique à un seul argument ne prouve pas la correspondance au reçu initial.

Le vérificateur lit sa liste informative dans `/opt/qmaps/server/db/upgrades`
du conteneur **`qmaps-db` actif**. La ligne
`registry_matches_shipped_upgrades true` compare les noms des fichiers présents
à cet emplacement. Un écart affiche `registry_pending_or_unknown` et son diff.
Ce résultat est informatif. Le rapport d’audit exécuté depuis le checkout
épinglé fournit la liste de référence du candidat.
Le contrôle des droits de la copie restaurée vérifie aussi les permissions
accordées colonne par colonne sur les comptes privés pour `anon` et
`authenticated`.

## Application du reliquat, puis preuve

Après audit conforme ou reliquat compris, sauvegarde restaurée et fenêtre
convenue, vérifier la configuration Compose effective de `qmaps-api-postgresql`.
Elle doit identifier le `qmaps-migrate` existant et sa base `qmaps` sur le
service `qmaps-db` dont le conteneur et le volume ont été contrôlés. Vérifier
que le contexte de construction de `qmaps-migrate` correspond au candidat
approuvé et que son Dockerfile embarque `server/db/upgrades` sous
`/opt/qmaps/server/db/upgrades`. Relier l’identifiant de l’image utilisée par
le service au build de ce checkout. Limiter l’inspection aux champs
nécessaires, afin de garder les variables sensibles hors du journal.

Le service `qmaps-migrate` de la livraison Compose existante applique le
reliquat avec `/opt/qmaps/server/db/apply-upgrades.sh`, depuis son image
candidate. Confirmer son résultat avant le démarrage de `qmaps-api`. Le
migrateur saute les migrations déjà inscrites. Relancer l’audit du candidat
contre la base active (attendu `ok: true`), puis vérifier le SHA API servi et
le contrôle public `node scripts/verify-live-routing.mjs …` (attendu 48/48 pour
les options de cette procédure).


## Contrôles de restauration de l’API

Avant la restauration, `server/db/verify-backup.sh` indique l’empreinte SHA-256 de l’archive (`archive_sha256`), sa taille en octets (`archive_bytes`) et le nombre d’entrées de son catalogue (`archive_toc_entries`).

Après la restauration, le vérificateur compare les décomptes de fiches actives, d’avis, de profils, de contenus, de demandes des visiteurs, de préférences d’annuaire, de comptes privés et de reçus de migration. Il compare également les noms des migrations et leurs horodatages à la microseconde près.

Pour valider ces contrôles, exiger un code de sortie zéro et les deux lignes suivantes.

- `claim_workflow_restored true` confirme que la copie conserve les informations suivantes.
  - Le vérificateur compare les clés primaires, les contraintes d’unicité et les clés étrangères des demandes de revendication et de transfert, des reçus de création de fiche et des reçus de dépôt et de décision de transfert présents. Il compare également les colonnes et la condition de l’index unique partiel des dépôts de revendication. Renommer une clé ou un index sans changer sa définition reste possible.
  - Le contrôle compare les droits effectifs de `anon`, `authenticated` et `qmaps_gateway` sur les schémas `auth`, `public` et `qmaps_private` (USAGE). Pour les fonctions publiques préfixées par `qmaps_`, `public.has_role`, `auth.uid` et `auth.role`, il compare les signatures, le droit EXECUTE, le mode d’exécution et le propriétaire des fonctions SECURITY DEFINER. Il se fonde sur les fonctions présentes dans la source. Une restauration conforme préserve donc les droits existants. Les essais connectés restent nécessaires pour vérifier que ces droits suffisent.
  - Pour chaque colonne de `public.businesses` présente dans la source, le contrôle compare le droit de lecture effectif de ces trois rôles. Un droit accordé sur la table et des droits équivalents accordés colonne par colonne donnent le même résultat. La perte de la seule lecture de `owner_user_id` fait échouer la vérification même si tous les reçus sont intacts.
  - Le contrôle compare aussi les politiques de sécurité par ligne, leur activation et le propriétaire des tables de fiches, de profils, d’avis et d’actualités. Un titulaire peut perdre la lecture de sa fiche même si ses droits sur les colonnes sont intacts.
  - Pour les préférences, la comparaison couvre les politiques des catégories, de leurs associations et des catégories vérifiées. Si la vue des catégories effectives existe, sa définition et le mode `security_invoker` doivent correspondre à la source. Une ancienne sauvegarde antérieure à la migration 009 reste vérifiable.
  - La lecture des rôles dans `/me` exige les deux colonnes `user_id` et `role` de `public.user_roles`. Le vérificateur compare leurs droits de lecture effectifs, les politiques par ligne de la table et la définition de `public.has_role` utilisée par la console. Des droits équivalents sur les deux colonnes suffisent pour la comparaison.
  - Pour les menus, le contrôle couvre toutes les pages et les brouillons indisponibles. Il compare la fiche, l’article, le nom, la description, la catégorie, le prix, la devise, la disponibilité, l’ordre et la révision à la microseconde. PostgreSQL regroupe les empreintes par lots de 4 096 articles. Le contrôle compare aussi les définitions des fonctions de lecture publique et de gestion du menu. Une archive antérieure à la migration 043 sans table de menus reste vérifiable.
  - Pour chaque compte indépendant, le contrôle compare l’identifiant de connexion, son association au compte, l’état actif de l’utilisateur et les conditions de publication, y compris une suspension ou une valeur absente. Les rôles sont aussi comparés. Une décision approuvée peut subsister alors que le compte du titulaire est désactivé et que le reçu ne confirme plus l’attribution.
  - Pour chaque demande, le contrôle compare la décision, le titulaire, le nom et le statut de la fiche, même avant son attribution. Il vérifie séparément si le demandeur ou l’administrateur qui a rendu la décision bloque le titulaire. Le blocage peut masquer la fiche dans l’historique de l’un sans modifier celui de l’autre.
  - Depuis la migration 017, le contrôle compare chaque reçu de création de fiche avec son compte, sa référence, son lien à la fiche, l’empreinte de la saisie, le nom et la ville d’origine. Le contrôle compare aussi les droits effectifs de création de fiche du titulaire et les droits de lecture et d’écriture du reçu par la passerelle, même si le registre est vide. Les droits équivalents par colonne sont acceptés. Un reçu reste nécessaire après un changement de nom ou la suppression du lien. Sans lui, répéter la même demande peut créer une seconde fiche. Une ancienne sauvegarde sans cette table reste vérifiable si la migration 017 est absente du registre.
  - Pour chaque transfert, le contrôle compare la demande, les titulaires concernés, les identifiants, les dates, les auteurs et le statut. Il compare séparément le reçu de décision depuis la migration 035 et celui de création depuis la migration 038. Une attribution ultérieure ne remplace aucun de ces reçus. Le contrôle compare également la définition des fonctions de file, de calcul de version et de décision présentes de chaque côté. Les motifs et notes privés restent exclus. Une ancienne sauvegarde sans ces tables reste vérifiable si les migrations correspondantes sont absentes du registre.
  - Pour chaque fiche attribuée ou revendiquée, y compris celles créées directement, le contrôle compare l’identifiant, le titulaire, les états de revendication, d’activité et d’ouverture, le statut de publication, le nom, la description et l’adresse complète. Il distingue une valeur vide d’une valeur absente et vérifie la latitude et la longitude du repère.
  - Pour ces mêmes fiches, le contrôle couvre aussi le téléphone et le site du commerce, l’année de fondation et l’historique, les horaires hebdomadaires et leur résumé, les horaires spéciaux, les modalités de paiement, les langues et l’accessibilité. Pour les commodités, il compare la liste historique et les trois groupes modifiables (`boolean`, `single` et `multi`). Les autres métadonnées d’import ne font pas partie de cette comparaison.
  - Pour chaque fiche ayant des réglages d’accueil, le contrôle compare séparément l’ouverture des réservations et de la liste d’attente, même sans demande. Pour chaque demande de réservation ou de liste d’attente, il compare son identifiant, la fiche, le compte, le type, le statut, la taille du groupe, l’heure demandée et la date de création. Le nom du client est exclu de cette comparaison.
  - Le contrôle compare tous les choix actifs proposés dans l’éditeur de catégories, y compris ceux qu’aucune fiche n’utilise. Il vérifie leur identifiant, leur slug, leur nom, leur icône et leur ordre de tri.
  - Pour chaque catégorie directement associée à une fiche gérée, le contrôle compare le lien, l’identifiant de catégorie, son état actif, son slug, son nom et son icône.
  - Pour chaque actualité et chaque bouton de la vitrine, y compris les brouillons, le contrôle compare l’identifiant, la fiche, le type, le titre, le texte, le lien, l’état de publication et la date de création qui détermine l’ordre du fil. Il compare les droits de lecture et d’insertion effectifs sur chaque colonne de `public.business_content` ainsi que la définition des fonctions de modification de l’adresse, de l’actualité et du bouton. Une archive qui rétablit l’ancien lien après un transfert échoue même si les décomptes restent identiques.
- `directory_preferences_restored true` confirme, pour chaque couple compte et fiche, le retrait et la date de consultation à la microseconde près. Le vérificateur compare aussi la visibilité de chaque consultation pour le compte concerné, en tenant compte des blocages de titulaires. Pour les visites visibles, il compare la ville et les identifiants triés des catégories actives, y compris les catégories de restaurants vérifiées encore admissibles selon la migration 009. Il le fait avant la limite des 25 visites affichées, par lots de 4 096 préférences dans l’ordre des clés. Une fiche retirée ne fournit ni ville ni catégories à ce contrôle. Sur la version à six migrations, seules les catégories directement affectées existent. Dès que le registre, la table ou la fonction indique la présence de la migration 009, le contrôle exige de pouvoir lire les catégories vérifiées.
  - Le vérificateur compare les définitions des clés des préférences avec la source, même sur une table vide. La migration 005 prévoit une clé primaire immédiate sur le couple compte et fiche pour `ON CONFLICT` et deux suppressions en cascade. Un écart peut laisser les lectures intactes et faire échouer la prochaine écriture. Les index uniques autonomes sont aussi comparés selon leurs colonnes clés, leur état et leur prédicat. Leur nom et les colonnes ajoutées en `INCLUDE` peuvent différer. La comparaison seule ne certifie pas la conformité du schéma source à la migration.
  - Les deux routes de santé de l’API répondent 503 si le couple compte et fiche ne dispose plus d’une clé unique immédiate utilisable par `ON CONFLICT`. Une clé partielle seule ne suffit pas. L’ordre inverse des deux colonnes et les colonnes supplémentaires en `INCLUDE` sont acceptés. Si la clé manque, une consultation ou un retrait valide reçoit 503 avec `directory_preference_not_attempted`. Les historiques restent lisibles si les autres dépendances sont disponibles.
  - Même en l’absence de consultations, le vérificateur compare les droits effectifs de `anon`, `authenticated` et `qmaps_gateway` sur chaque colonne des préférences (lecture, insertion et mise à jour) et sur les catégories, leurs associations et les sources de catégories effectives et vérifiées présentes dans la version (lecture). Un droit accordé sur toute la table peut être remplacé par les mêmes droits colonne par colonne. Tout écart avec la source fait échouer le contrôle, sans modifier les droits.

PostgreSQL calcule les empreintes sans inclure les coordonnées de contact des demandeurs, les messages, les preuves, les notes privées ou le texte des actualités. Les mots de passe, les codes de récupération et les sessions sont exclus. Le vérificateur ne journalise ni ces empreintes, ni les identifiants de connexion, ni les adresses ou repères des commerces. Il compare la copie à deux lectures de la source, avant et après restauration. Si les décomptes ou les empreintes de la source changent entre ces lectures, créer une nouvelle sauvegarde pendant une période stable et recommencer.

La CI utilise des données synthétiques pour vérifier le rejet des archives altérées, même à décomptes identiques. Elle contrôle aussi les droits sur la copie restaurée. Avant chaque simulation de mise à niveau, elle vérifie une sauvegarde de la version de départ avec le script candidat.

## Contrôle de la route privée des avis propriétaires

Le code serveur de `f1e50b93` contient déjà le handler `GET /v1/places/:id/owner-reviews` et son alias navigateur. Le SHA API LIVE historique `8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396` ne contient pas ce handler ; le HTTP 404 observé est donc cohérent avec une image API antérieure, pas la preuve d’un défaut du handler actuel.

Après livraison autorisée du backend, vérifier sans session :

```sh
node scripts/verify-live-routing.mjs \
  --api-sha "$QMAPS_APPROVED_API_SHA" \
  --owner-reviews "0000126e-ecb9-4abd-8667-c7261fd03fa7"
```

Le nouveau contrôle vérifie les quatre bases API (trois proxys navigateur et `api.qmaps.ca`) et exige HTTP 401 JSON exact `{\"error\":\"Connexion requise\"}` avec `Cache-Control: private, no-store`. Un HTTP 404, une redirection, un JSON différent ou un cache public est un échec. Ce contrôle anonyme ne prouve pas un parcours marchand authentifié.

**Garde de livraison inchangée :** aucun déploiement ni migration de production avant confirmation de la ressource/du volume réels, audit du registre, archive neuve sans purge, SHA-256, TOC et restauration isolée comparée.
