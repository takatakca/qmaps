# QMAPS — Contrat de l’histoire du commerce

État : tranche en cours sur la branche taktak/qmaps-classic-histoire-20261210. Aucun déploiement ni SQL LIVE.

## Données

- founding_year : entier facultatif, null ou année comprise entre 1000 et l’année courante.
- business_history : texte facultatif, null ou au plus 2 000 caractères Unicode.
- Les sauts de ligne et tabulations sont autorisés; les caractères de contrôle non imprimables sont refusés.
- Le serveur préserve exactement le texte hérité resoumis sans modification; une chaîne vide nouvelle est normalisée à null.
- Les deux champs sont lus et écrits comme une seule révision. Une écriture partielle ou basée sur un état périmé est refusée.

## API et sécurité

- GET/PUT /v1/places/:id/history?account=:viewer.
- PUT reçoit founding_year, business_history et expected { founding_year, business_history }.
- La migration 028-owner-place-history.sql ajoute une fonction SECURITY DEFINER avec search_path vide, verrou de ligne, comparaison des deux valeurs attendues et EXECUTE limité à authenticated.
- La projection publique de l’annuaire expose les deux champs. La description du profil reste indépendante et n’est pas modifiée.
- L’éditeur OwnedWorkspace conserve le brouillon en cas de conflit et ne confirme que le reçu exact ou une relecture identique après une réponse ambiguë.

## Recette

Pile PostgreSQL/API jetable : lecture propriétaire, 404 autre propriétaire, 401 invité, mise à jour atomique, reçu public, conflit 409, idempotence, effacement, année invalide, texte trop long, caractères de contrôle et refus des clés supplémentaires. Tests de composant : sauvegarde, conflit et limites de l’année.

La migration 028 n’est pas autorisée en production dans cette tranche. Backup/restore et registre de production doivent être relus via l’accès opérateur avant toute livraison API.
