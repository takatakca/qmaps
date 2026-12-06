# QMAPS — recette client et commerçant

Comparaison du 21 novembre 2026. Points de référence visités dans le navigateur : [Yelp Montréal](https://www.yelp.ca/montreal-qc-ca) et [Yelp pour les entreprises](https://biz.yelp.com/). Le parcours client a couvert la recherche de restaurants, les filtres, une fiche et l’éditeur d’avis. Le parcours commerçant a couvert l’accueil, les informations, les avis et les présentations de Connect, du bouton d’action et de Guest Manager. Les pages commerciales de Yelp décrivent certaines options payantes. Une démonstration dans un compte ayant souscrit à ces options reste nécessaire pour en comparer les détails.

| Parcours | État de QMAPS dans cette branche | Recette sur une instance QMAPS disposant des migrations |
| --- | --- | --- |
| Recherche et services | Filtres de livraison, de commande pour emporter, de réservation et d’accessibilité. Les résultats textuels et les résultats par catégorie respectent les mêmes filtres. | Déclarer un service dans les attributs du commerce, chercher dans une catégorie, combiner avec une note et un prix, puis rouvrir le lien filtré. |
| Fiche et recommandations | Favoris persistants depuis les cartes et les fiches, partage, galerie, choix Oui/Non privé et modifiable. | Enregistrer une fiche, la retrouver dans Mes favoris, la copier dans une collection et la retirer des favoris. Vérifier les résultats après reconnexion. |
| Photos et vidéos | Galerie du propriétaire et médias des visiteurs. Le téléversement des clients utilise leur propre dossier. Le dépôt conserve les légendes et distingue les photos des vidéos. | Envoyer un média, ouvrir la fiche dans un autre compte, vérifier le rendu, puis vérifier la modération. Tester aussi un téléversement interrompu. |
| Publications et bouton d’action | Le propriétaire choisit son commerce, enregistre un brouillon, publie, modifie ou retire la publication. La fiche active affiche le contenu publié et le lien HTTPS choisi. | Ouvrir une seconde session comme visiteur. Vérifier le brouillon invisible, la publication visible et sa disparition après retrait. |
| Logo, historique et points forts | Logo par adresse HTTPS, année de fondation, historique et jusqu’à six points forts déclarés par le commerçant. | Modifier la bonne fiche, vérifier la vitrine et confirmer que le deuxième commerce a conservé ses propres valeurs. |
| Boîte de réception | Une conversation privée relie un client, un commerce et son propriétaire. La boîte du commerçant et l’espace Messages du client présentent les réponses. | Envoyer une question, répondre depuis le portail et rouvrir la conversation des deux côtés. Un deuxième commerce doit être incapable de la lire. |
| Réservations et liste d’attente | Activation par commerce, demande avec taille de groupe, acceptation, refus, annulation et clôture. L’heure de réservation est exprimée en heure de Montréal. | Faire une demande, la confirmer côté commerce, vérifier le statut côté client et fermer la liste aux nouvelles demandes. |
| Avis, horaires, menu et revendication | Fonctions présentes avant cette branche. Accueil, résultats et fiche de La Banquise visités sur QMAPS.ca. | Exercer le cycle de modération et de réponse, les exceptions d’horaire et la revendication avec des comptes d’essai. |
| Projets, devis, statistiques, publicité et facturation | Écrans et intégrations présents dans le dépôt. La mesure des prospects et la personnalisation d’annonces demandent une comparaison approfondie. | Valider attribution, isolation des commerces, parcours Stripe en mode test, retour du webhook et annulation sans facturation réelle. |
| Placement à table, capacité par service, délais d’attente, SMS aller-retour et distribution de réservations | Le pilote traite des demandes manuellement. Ces fonctions avancées de gestion de salle restent à réaliser. | Tester capacité, annulations simultanées, disponibilités et notifications avant toute promesse de réservation instantanée. |
| Accueil téléphonique | La page mène aux demandes du commerce et au contact par courriel. La réception des appels et le routage vocal restent à intégrer. | Faire un appel entrant réel vers un numéro autorisé et vérifier le transfert et la prise en charge en français. |
| Fil d’activité, abonnements sociaux, événements, interface mobile native et produits partenaires | Comparaison détaillée et essais métier encore à faire. | Définir les parcours québécois à reproduire et les essayer de bout en bout. |


## Addendum — comparaison Yelp / QMAPS, 5 décembre 2026

### Référence et limites d’observation

La référence détaillée reste `docs/spec-interface-yelp-reference.md`, observée sur `biz.yelp.ca` le 31 octobre 2026 (bureau, desktop, fiche PPP Pizzeria NDG). Elle décrit 15 écrans/panneaux. Le présent audit cartographie ces éléments vers le portail QMAPS actuel. Il s’agit d’une comparaison de structure et de comportements; aucune marque, aucun texte ni aucune donnée Yelp ne doit être repris dans QMAPS.

La session de navigateur connectée n’a pas fourni le contexte de page Yelp for Business pendant cette reprise. Je ne revendique donc aucune nouvelle observation live du tableau Yelp, et aucune connexion, modification, publication ou commande n’a été effectuée. Le panneau Billing Yelp n’était déjà pas visible dans l’observation de référence, car il exigeait une nouvelle authentification. Le précédent `docs/yelp-parcours.md` du 21 novembre reste un reçu historique, mais ses références PostgREST et ses SHA ne décrivent plus l’architecture actuelle.

### Matrice des 15 écrans

| # | Référence Yelp | Équivalent QMAPS actuel | État vérifié et écart restant |
| --- | --- | --- | --- |
| 1 | Overview / Performance | `/merchant/home`, `/merchant`; `MerchantHome`, `MerchantOverview`, `MerchantPerformance`, `MerchantAnalytics` | **Présent, hybride.** Le résumé, les rappels et les statistiques existent. `MerchantHome` lit encore `businesses` et `profiles` via Supabase; `MerchantOverview` écrit les photos dans Supabase Storage. Pas encore un parcours alimenté entièrement par l’API QMAPS. |
| 2 | Business Information | `/merchant/business-info`; `MerchantBusinessInfo` | **Présent, hybride.** L’écran de fiche existe. Les champs et la session restent liés au portail Classic; l’API QMAPS n’expose pas encore une mise à jour complète de la fiche commerçant. |
| 3 | Edit dialogs | Modales `src/components/merchant/info` et éditeurs associés | **Présents, migration incomplète.** Les modales d’informations, d’heures, d’heures spéciales, d’historique et de spécialités existent. Les sauvegardes doivent être vérifiées une par une puis raccordées à l’API propriétaire. |
| 4 | Photos manager | `/merchant/photos`; `MerchantPhotos`, `MerchantOverview` | **Présent, hybride.** Ajout, retrait et gestion de photos sont dans le portail Classic, encore avec Supabase Storage et `businesses.photos`. La galerie QMAPS indépendante existe dans `/compte` et dans `qmaps_private.media`, mais elle n’a pas remplacé le gestionnaire Classic. |
| 5 | Reviews | Onglet Reviews de `/merchant`; `MerchantReviews` | **Présent, hybride.** L’interface de lecture/réponse existe; la réponse du propriétaire appelle encore l’Edge Function `merchant-reply-review`. L’API QMAPS possède les routes d’avis et de réponse propriétaire, à raccorder à l’écran Classic. |
| 6 | Finish page set up | `/merchant/optimization`; `MerchantOptimization`, `CompletenessCard` | **Partiel.** Les rappels et la complétude sont présents; le parcours guidé complet, ses états sauvegardés et sa validation de bout en bout restent à tester. |
| 7 | Logo | `/merchant/highlights`; `MerchantHighlights` (`logo_url`) et `/merchant/upgrade` | **Partiel.** Un champ de logo existe avec les points forts; il n’y a pas encore de parcours autonome complet adossé au stockage QMAPS. Les offres et tarifs Yelp ne sont pas à copier. |
| 8 | Business Highlights | `/merchant/highlights`; `MerchantHighlights` | **Présent, Classic.** Les points forts sont éditables, mais le chemin de données reste Supabase. |
| 9 | Call to Action | `/merchant/cta`; `MerchantCTA` | **Écran présent.** Le raccordement à un service QMAPS autonome et à une éventuelle offre QMAPS reste à valider; aucune offre payante n’a été activée. |
| 10 | Page Upgrades | `/merchant/upgrade`; `MerchantUpgrade` | **Partiel.** Les modules d’amélioration sont présentés; les droits, abonnements et reçus de paiement QMAPS ne sont pas opérationnels. |
| 11 | Yelp Connect | `/merchant/connect`; `QmapsConnect` | **Équivalent QMAPS distinct.** L’écran Connect existe, mais ce n’est pas une intégration Yelp Connect; vérifier les connexions QMAPS propres et leurs reçus. |
| 12 | Inbox | `/merchant/inbox`, `/merchant/messages`; `MerchantInbox`, `MerchantMessages` | **Partiel.** Les écrans existent; la messagerie privée Classic reste dépendante de la pile Supabase. Les routes QMAPS de messagerie ne sont pas encore complètes. |
| 13 | Billing | `/merchant/billing`, `/merchant/billing/plans`; `MerchantBilling`, `MerchantBillingPlans` | **Bloqué.** L’écran existe, mais les fonctions de facturation répondent `503 provider_not_configured`; aucun compte QMAPS Sandbox n’est disponible dans la connexion Stripe actuelle. Aucun paiement effectué. |
| 14 | Yelp Ads wizard | `/merchant/ads`, `/merchant/sponsored`; `MerchantAds`, `MerchantSponsored` | **Partiel / bloqué.** Le parcours et les brouillons d’annonces existent. Le paiement, les reçus Checkout/webhook et l’activation d’une campagne QMAPS ne sont pas validés. Aucune campagne payante activée. |
| 15 | Dropdowns and panels | `/merchant/more`, `/merchant/notifications` et navigation globale | **Présent, comparaison UX incomplète.** Menus et notifications existent. La navigation mobile QMAPS utilise notamment une barre inférieure plutôt que la barre latérale fixe observée sur Yelp desktop; vérifier le comportement responsive sans copier l’habillage Yelp. |

**Fonctions QMAPS additionnelles :** `/merchant/guest-manager`, `/merchant/menu`, `/merchant/services`, `/merchant/leads` et `/merchant/analytics` étendent le parcours QMAPS; elles ne constituent pas des copies directes d’écrans Yelp.

### Preuves de test et portée réelle

- Le workflow `merchant-journeys.yml` a réussi sur la révision principale, mais il démarre encore la CLI Supabase locale et PostgREST. Il valide donc les parcours historiques Classic, pas une bascule complète vers l’API QMAPS.
- Le workflow `QMAPS independent PostgreSQL and API` valide séparément le backend propriétaire et ses routes. Ses succès ne prouvent pas que les écrans Classic ci-dessus utilisent déjà cette API.
- Les 44 contrôles publics sur deux réseaux et les parcours API indépendants attestent la santé publique de l’API et la protection des routes privées; ils ne constituent pas une recette authentifiée des 15 écrans marchands.
- La phase 7 historique documente 108/108 contrôles marchands dédiés réussis. Ce résultat reste un reçu de la pile hybride, pas une preuve de migration zéro-Supabase.

### Livraison suivante

1. Migrer chaque écran Classic vers la session QMAPS et ses routes API, en gardant l’interface existante et sans créer un second tableau de bord.
2. Prioriser la mise à jour complète de la fiche, la galerie, les avis/réponses, la messagerie et le gestionnaire client; ensuite seulement les annonces et la facturation.
3. Ajouter une recette Chromium sur une pile QMAPS-only jetable avec deux identités distinctes et des parcours client/commerçant. Les écritures restent hors production.
4. Ne retirer aucune dépendance Supabase, aucun volume et aucun abonnement tant que les parcours de remplacement, la restauration et la bascule n’ont pas été vérifiés.

Signé **Codex — ChatGPT Work**.

---

## Vérifications sur QMAPS.ca

Les livraisons [nº 12](https://github.com/takatakca/qmaps/pull/12) et [nº 14](https://github.com/takatakca/qmaps/pull/14) sont en production. Le 21 novembre, le manifeste public indiquait `efec629`. La page de Montréal affiche Chez Schwartz et La Banquise. Le filtre « Livraison » sur la recherche de restaurants à Montréal garde la ville dans le lien et passe de deux résultats à zéro avec les services déclarés ce jour-là. Les tests de la deuxième livraison couvrent aussi le service de 16 h à 3 h illustré dans le dossier Yelp de Notre-Dame-de-Grâce.

## Publication et critères de bascule

Les cinq migrations datées du 21 novembre sont additives. La CI applique les migrations à PostgreSQL et exerce les règles d’accès avec des identités de test. Trois parcours passent aussi par l’API HTTP PostgREST avec un client et deux commerçants : publier un bouton, confirmer une réservation et répondre à un message privé. Les tests React vérifient aussi le bouton publié et le refus d’enregistrement. Ces contrôles doivent être complétés sur la pile qui dessert QMAPS avec de vrais services Auth, Storage et PostgREST.

Avant de fusionner vers la branche de déploiement, appliquer les migrations dans un environnement de recette restauré, essayer les parcours du tableau et sauvegarder la base source. Pour la production, livrer d’abord le schéma compatible avec l’ancienne interface, puis le frontend. Une restauration du précédent frontend conserve les données ajoutées. Le transfert vers Coolify et la décision de facturation suivent un chantier distinct.
