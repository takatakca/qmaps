# QMAPS — Ce qui reste pour terminer le lancement

_Audit du 1er décembre 2026, heure de Montréal. Base de l’audit `96e6f978e4c08283b1f3108f533dff7981f30cb9` (PR #146)._

**Sur le périmètre complet, 3 blocs sont documentés et 13 restent à fermer, sur 16.** Le lancement web représente 7 des 13 blocs restants. Le périmètre complet en ajoute 6 pour la bascule autonome, l’enrichissement de l’annuaire et les applications. Un bloc est un résultat vérifiable, pas un nombre de bogues, un pourcentage d’effort ou un délai. Une preuve historique ou de recette ne ferme pas une validation demandée sur la version actuelle en production.

## Trois blocs documentés

| Bloc | Preuve |
| --- | --- |
| 1. Web public et API de base | La [livraison #146](https://github.com/takatakca/qmaps/issues/17#issuecomment-7314824071) est servie sur qmaps.ca et www.qmaps.ca. L’API PostgreSQL `6d828b39d57c808a667efefcf80ab8945956c888` répond, ainsi que la pagination et le `401` sans session de #35. Sur chaque domaine, le navigateur a confirmé cinq pages légales en français et en anglais, trois redirections invitées, trois formulaires d’inscription (sans soumission) et les notes de version. Les [1 346 tests et 16 contrôles statiques](https://github.com/takatakca/qmaps/actions/runs/46675859647) sont des preuves de dépôt, pas des preuves de parcours connecté. |
| 2. Parité du catalogue FLEXS | Le [relevé public des 155 634 identités](https://github.com/takatakca/qmaps/issues/17#issuecomment-7276695589) ne présente aucun manque, ajout inattendu ou doublon. Le pilote est inclus. Ne pas réimporter ce catalogue. |
| 3. Réception des courriels de support | Les [quatre boîtes officielles ont reçu le test](https://github.com/takatakca/qmaps/issues/41#issuecomment-7238904700). Cette preuve ne couvre pas la surveillance ni les délais de réponse. |

## Sept blocs à fermer pour le lancement web

| Bloc | Preuve de clôture attendue |
| --- | --- |
| 4. API des revendications et de la gestion | Le web et l’API ont des révisions différentes. Sur les deux domaines, les GET invités `/places/:id/claim`, `/places/:id/profile` et `/console/claims` renvoient `404` sur l’image servie. Amener l’API aux fonctionnalités de lancement, puis attester du SHA, de la protection des routes, des migrations et de la lecture des médias sur la cible réelle. La [CI PostgreSQL](https://github.com/takatakca/qmaps/actions/runs/46675859163) ne confirme pas l’état de cette cible. |
| 5. Client, avec deux comptes de recette | Revalider inscription, connexion, déconnexion, les parcours client prévus et la persistance de la consultation et du retrait #35 après reconnexion, isolés entre deux comptes. Il existe un [succès historique en production](https://github.com/takatakca/qmaps/issues/6#issuecomment-7208896100) et un succès en recette jetable sur la base de l’audit. Il ne s’agit pas d’une nouvelle preuve sur cette livraison. |
| 6. Commerçant | Avec un compte et une fiche de recette autorisés, prouver revendication et accès à la bonne fiche, publication et rendu de la Vitrine, puis annonce soumise, modérée et visible. L’ancienne recette de production s’arrête aux conditions de publication. La [recette authentifiée](verification-authentifiee-qmaps.md) distingue connexion et écritures métier. |
| 7. Administrateur | Prouver l’accès positif à la console ainsi qu’une revendication vérifiée et les décisions de modération et de fermeture prévues, avec leurs reçus et audit. Le refus aux invités et non-admins et la recette isolée ne remplacent pas ces preuves. |
| 8. Stripe Sandbox | Sur la [préproduction isolée](preproduction-verification-stripe-sandbox.md), obtenir un Checkout en Sandbox, la livraison du webhook signé, un reçu unique et le bon état d’abonnement, une relivraison sans doublon et le parcours portail. Aucun paiement réel. |
| 9. Exploitation et support | Confirmer la surveillance des boîtes et leurs délais de réponse, la garde des 72 premières heures et la procédure de retour arrière adaptée aux révisions et au schéma. Voir le [dossier de lancement](final-launch-handoff.md) et la [fiche de clôture](final-owner-signoff.md). |
| 10. Feu vert du titulaire | Dater la décision de lancement une fois les preuves réunies. La [signature finale](final-owner-signoff.md) n'est pas une autorisation supplémentaire pour les livraisons déjà approuvées. |

## Six blocs supplémentaires pour terminer le rebuild complet

| Bloc | Preuve de clôture attendue |
| --- | --- |
| 11. Bascule complète hors Supabase | Les parcours Classic utilisent encore son SDK pour Auth, Storage et des fonctions. Démontrer la parité des comptes, données et médias, vérifier tous les parcours de remplacement, puis retirer les dépendances. Ne rien résilier avant la bascule prouvée. Voir le [périmètre du rebuild](https://github.com/takatakca/qmaps/issues/17). |
| 12. Enrichissement des fiches | Prévisualiser sur la cible les 7 139 candidats vérifiés pour les épingles et les 3 182 correspondances de classement des restaurants, puis vérifier uniquement le lot effectivement accepté et publié. Ce sont des chiffres de recette, pas des compteurs de publication. [Suivi des lots](https://github.com/takatakca/qmaps/issues/17#issuecomment-7290658555) |
| 13. Candidat Android distribuable | Tester sur un téléphone Android réel et signer le candidat actuel. L’[ancien RC3 signé](https://github.com/takatakca/qmaps/releases/tag/mobile-1.0.0-rc.3) ne couvre pas la version actuelle. [CI native](https://github.com/takatakca/qmaps/actions/runs/46656989806) |
| 14. Google Play | Confirmer le dépôt, le parcours sur le canal prévu et le statut de distribution du candidat actuel. Le [suivi historique](https://github.com/takatakca/qmaps/issues/17#issuecomment-7073586707) atteste un brouillon de test interne, pas une mise en ligne publique. |
| 15. Amazon Fire | Qualifier le candidat actuel sur Fire et obtenir le statut de publication correspondant. Le [suivi historique](https://github.com/takatakca/qmaps/issues/17#issuecomment-7073586707) atteste un ancien build soumis à examen, pas son acceptation actuelle. |
| 16. iPhone et App Store | Obtenir l’archive signée sous l’équipe Apple du titulaire, tester sur iPhone réel, puis consigner le dépôt TestFlight/App Store et son résultat. La [CI native](https://github.com/takatakca/qmaps/actions/runs/46656989806) prouve la compilation et le lancement sur simulateur, pas ces trois résultats. |

La Vitrine inclut une fiche, un menu et un bouton d’action, pas de panier, de commandes, de stocks ou de paiement de produits sur QMAPS. Ce serait un périmètre à ajouter explicitement. Le [push marketing](https://github.com/takatakca/qmaps/issues/9) est fermé comme non planifié et n’entre pas dans le compte.

## Contrôle reproductible des routes de revendication

Avec le SHA complet de l’image API à valider et l’UUID d’une fiche publique de référence :

```sh
node scripts/verify-live-routing.mjs --directory-pages --api-sha "$API_SHA" --claim-routes "$PLACE_UUID"
```

Les huit contrôles sont des GET anonymes sur les deux domaines. Ils couvrent la revendication et le profil de la fiche désignée, la file de la console et l’historique privé `/me/claims`. Un `401` JSON confirme la présence de la route et son refus invité. Un `404` ou une réponse HTML bloque la validation, même si le SHA correspond. Ces contrôles ne prouvent ni une revendication acceptée ni une modification de fiche ou de catégorie.

### Lecture d’une photo publique après le déploiement de l’API

Choisir une fiche et une photo **déjà publiques**, par exemple la photo de couverture visible sur la première page de sa galerie. Renseigner leurs UUID sans téléverser de photo de recette en production.

```sh
node scripts/verify-live-routing.mjs --api-sha "$API_SHA" --media-place "$PLACE_UUID" --media-photo "$PHOTO_UUID"
```

Le contrôle confirme que la même photo est annoncée par la galerie sur les deux domaines et que les deux réponses servent le même contenu PNG ou JPEG, limité à 3 Mio, sans suivre de redirection. Une galerie vide, un média absent, une page HTML ou des octets différents bloque la preuve. Aucun jeton, identifiant de média ou contenu d’image n’est imprimé par ce contrôle. Il vérifie un échantillon public sur la révision sélectionnée, pas la parité du stockage ni un téléversement.
