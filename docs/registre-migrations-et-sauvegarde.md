# Registre des migrations et sauvegarde — procédure opérateur

Objectif : auditer le registre réel `qmaps_private.schema_migrations`, prouver
une sauvegarde/restauration sur la cible exacte, puis appliquer seulement les
migrations manquantes. Rien ici ne déploie, ne purge ni ne modifie des données.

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

Depuis la ressource Compose `qmaps-api-postgresql` (session opérateur) :

1. Repérer le conteneur PostgreSQL : `docker compose ps -q qmaps-db`.
2. Depuis un checkout du dépôt à la révision servie par l'API
   (`GET /v1/release`), exécuter :
   `node scripts/audit-migrations-registry.mjs --container <id>`.
   La session SQL est forcée `default_transaction_read_only=on`.
3. Lire le rapport JSON : `missing` = migrations à appliquer ;
   `unknown` = lignes du registre sans fichier dans le dépôt — **à expliquer
   avant toute action** ; `ok: true` = registre conforme, rien à appliquer.

Ne jamais réappliquer une migration déjà inscrite : `apply-upgrades.sh` saute
de lui-même tout fichier présent dans le registre et n'applique que le reste.

## Sauvegarde sans purge et restauration de contrôle

L'instruction du 7 décembre reste en vigueur : pour l'opération de production,
**ne pas utiliser `backup.sh`**, qui supprime les archives au-delà de sept.
Faire un dump direct, sans rotation :

```sh
docker exec <db> pg_dump -h /var/run/postgresql -U postgres -d qmaps \
  --format=custom --file=/var/backups/qmaps/qmaps-operateur-<date>.dump
```

Puis contrôler la restauration avec le vérificateur embarqué, qui échoue si le
registre restauré diffère du registre source :

```sh
docker exec <db> sh /opt/qmaps/server/db/verify-backup.sh \
  /var/backups/qmaps/qmaps-operateur-<date>.dump
```

La ligne `registry_matches_shipped_upgrades true` confirme en plus que le
registre couvre exactement les fichiers livrés dans l'image ; un écart est
affiché en diff (`registry_pending_or_unknown`) sans faire échouer la
vérification, car appliquer le reliquat relève de l'étape suivante.

## Application du reliquat, puis preuve

Seulement après un audit `ok` ou un `missing` compris, une sauvegarde vérifiée
et la fenêtre convenue : `sh /opt/qmaps/server/db/apply-upgrades.sh` dans le
conteneur BD (idempotent), puis relancer l'audit (attendu : `ok: true`) et le
gate public `node scripts/verify-live-routing.mjs …` (attendu : 48/48).
