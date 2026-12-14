# Registre des migrations et sauvegarde — procédure opérateur

Cette procédure audite le registre réel `qmaps_private.schema_migrations`,
vérifie une sauvegarde par restauration sur une base temporaire, puis applique
les migrations manquantes de la révision candidate approuvée.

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
docker exec -i "$db" sh -s -- "$archive" \
  < "$QMAPS_CANDIDATE_CHECKOUT/server/db/verify-backup.sh"
```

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


## Contrôles renforcés du candidat — 13 décembre 2026

Le vérificateur `server/db/verify-backup.sh` du candidat émet désormais, avant restauration :

- `archive_sha256` : empreinte SHA-256 calculée sur l’archive exacte ;
- `archive_bytes` : taille en octets ;
- `archive_toc_entries` : nombre d’entrées du catalogue `pg_restore --list` non vide.

Après restauration, il compare les décomptes des tables métier suivantes : fiches actives, avis, profils, contenu des fiches, comptes privés et reçus de migration. Les décomptes source sont lus avant et après la restauration ; si la source change pendant la fenêtre, le contrôle échoue et demande une nouvelle archive dans une fenêtre stable. Les décomptes restaurés doivent être identiques aux deux lectures source. Les reçus de migration restent comparés exactement, horodatages inclus à la microseconde.

Ces décomptes ne remplacent pas les empreintes métier synthétiques ni la comparaison exacte des reçus. Ils ne prouvent pas à eux seuls l’identité de toutes les lignes métier. La restauration isolée complète et les contrôles de droits demeurent obligatoires.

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
