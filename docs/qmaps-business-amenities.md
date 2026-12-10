# QMAPS — Contrat des commodités du commerce

État : tranche active sur `taktak/qmaps-classic-commodities-20261210`. Migration 029 additive, non appliquée en production.

## Données

- Les groupes structurés `boolean`, `single` et `multi` restent compatibles avec `src/lib/businessAttributes.ts`.
- Le miroir historique `businesses.amenities` est maintenu pour les lecteurs Classic qui ne sont pas encore migrés.
- Les valeurs entrantes sont validées côté serveur contre la liste blanche de groupes et d'options; les clés et valeurs inconnues sont refusées.
- Les écritures sont atomiques et utilisent une version attendue pour les trois groupes et le miroir historique.

## Préservation des métadonnées

La migration `029-owner-place-amenities.sql` ne remplace jamais l'objet `attributes` complet. Elle remplace uniquement les sous-clés `boolean`, `single` et `multi`, et conserve toutes les autres clés de premier niveau, notamment `qmaps_directory_import` (source, licence, identifiant externe et provenance). Le client ne reçoit pas ces métadonnées par l'endpoint privé des commodités.

## API et sécurité

- `GET/PUT /v1/places/:id/amenities?account=:viewer`.
- Le PUT reçoit `attributes`, le miroir `amenities` et `expected` avec les deux valeurs initiales.
- Fonction SQL `SECURITY DEFINER`, `search_path=''`, verrou de ligne, contrôle du propriétaire, comparaison de version et `EXECUTE` limité à `authenticated`.
- L'éditeur `OwnedPlaceAmenities` est monté dans `OwnedWorkspace`; il vérifie la session, conserve le brouillon, détecte le conflit 409 et n'accepte que le reçu exact ou une relecture identique.

## Recette

La recette PostgreSQL/API jetable couvre liste blanche, miroir historique, isolation propriétaire/invité/autre compte, conflits, idempotence, projection publique et préservation de `qmaps_directory_import`. Aucun SQL 029 ni déploiement API LIVE n'est autorisé par cette tranche. La migration réelle exige d'abord accès Coolify, registre, sauvegarde custom sans purge et restauration de contrôle.
