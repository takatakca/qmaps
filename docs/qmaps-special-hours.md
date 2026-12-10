# QMAPS — Contrat des heures spéciales

État de cette tranche : code proposé sur une branche dédiée, sans déploiement ni mutation de production.

## Contrat de données

JSON date-keyed, exemple :

{
  "2026-12-25": { "closed": true, "blocks": [] },
  "2026-12-31": {
    "closed": false,
    "blocks": [{ "open": "18:00", "close": "03:00" }],
    "note": "Réveillon"
  }
}

- Clé = date civile locale au format strict YYYY-MM-DD; les dates impossibles sont rejetées.
- Une exception remplace l'horaire hebdomadaire pour toute la date ciblée.
- Une date ouverte accepte une ou deux plages; close inférieur à open signifie fermeture le lendemain. open égal close est invalide.
- Une date fermée n'accepte aucune plage.
- Note facultative, 100 caractères maximum.
- null ou {} efface toutes les exceptions.
- Le serveur canonise l'ordre des dates et des clés avant comparaison/persistance.

## API et sécurité

- GET/PUT /v1/places/:id/special-hours?account=:viewer.
- Le PUT exige special_hours et expected; toute clé supplémentaire est refusée.
- Migration 027-owner-place-special-hours.sql ajoute une fonction SECURITY DEFINER avec search_path vide, verrou de ligne, comparaison jsonb de la version attendue et droit EXECUTE limité à authenticated.
- L'éditeur indépendant vérifie le compte avant écriture, conserve le brouillon en cas de conflit et ne confirme que le reçu exact.
- La migration ne touche ni hours_json ni le résumé hours de la migration 026.

## Vérifications attendues

Pile PostgreSQL/API jetable : lecture propriétaire, 404 autre compte, 401 invité, fermeture, deux plages, passage à minuit, dates impossibles, plages invalides, conflit 409, idempotence, effacement et non-mutation hors propriétaire. Tests de composant : ajout, enregistrement, reçu, conflit et plage invalide.

Aucune application de la migration 027 en production n'est autorisée par cette tranche; suivre le runbook de sauvegarde/restauration et l'accès opérateur avant toute livraison API.
