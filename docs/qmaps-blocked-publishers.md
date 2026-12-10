# Éditeurs bloqués dans le compte Web indépendant

Le lien **Éditeurs bloqués** dans `/compte` permet de retrouver les blocages du même compte QMAPS, y compris ceux créés dans les applications mobiles. Le déblocage ne publie ni ne modifie de fiche. Il retire le filtre pour ce compte seulement. La gestion des blocages n’ajoute pas de commande de blocage à la fiche Web.

Le Web n’affiche cette commande que si `/me` annonce `publisher_block_management_available`. Il utilise `GET /v1/browser/me/publisher-blocks?account=<compte>` et `DELETE /v1/browser/me/publisher-blocks/<blocage>?account=<compte>`. La liste et le reçu nomment le compte exact, les réponses ne sont pas mises en cache, et les anciennes routes natives `/v1/me/blocked-publishers` restent inchangées.

Un reçu incomplet ou une réponse perdue n’entraîne aucun second envoi. Une nouvelle lecture de la liste peut confirmer que le blocage n’existe plus, sans attribuer sa suppression à cette action. Une session refusée masque les données jusqu’à ce que le compte soit vérifié et sa liste relue.

Le contrôle anonyme en production peut vérifier la révision servie et le `401` JSON de la route Web par `GET` sans cookie. Il ne prouve pas le déblocage authentifié. Le parcours complet se vérifie sur une pile isolée avec un blocage de recette.
