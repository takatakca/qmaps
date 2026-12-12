# Stripe — API QMAPS indépendante

Suivi : [issue #17](https://github.com/takatakca/qmaps/issues/17). Le backend Checkout, portail et webhook fonctionne avec Node/PostgreSQL. Le parcours de facturation dans l’espace QMAPS indépendant utilise ce backend et ses propres retours. Les écrans Classic conservent leurs fonctions Edge et leurs identités. Ce raccordement ne configure aucun compte Stripe et ne constitue pas une recette fournisseur ni une preuve de livraison. La [recette Node isolée](#recette-fournisseur-node-isolée) ci-dessous distingue ces étapes des contrôles locaux.

## Une seule logique de paiement

Les trois points d’entrée Edge et l’API Node utilisent le même cœur JavaScript dans `supabase/functions/_shared/stripe-billing-core.mjs` et sa politique dans `stripe-billing-policy.mjs`. Ce cœur ne dépend ni de Deno, ni du SDK Supabase. L’adaptateur Edge fournit son authentification et son stockage existants; Node fournit une véritable session QMAPS et `pg`.

Le SDK Stripe Node reste fixé à `16.12.0`, avec le contrat API `2024-06-20` déjà utilisé par Edge. Le transport Node n’effectue pas de nouvelle tentative automatique. Les reprises Checkout restent pilotées par la réservation persistante, ses paramètres immuables et sa clé d’idempotence.

| Route Node | Contrat |
| --- | --- |
| `POST /v1/places/{id}/billing/checkout` | Session Bearer QMAPS, corps JSON tel que `{ "plan": "pro" }`; forfait `starter`, `pro` ou `premium` |
| `POST /v1/places/{id}/billing/portal` | Session Bearer QMAPS, corps JSON `{}` |
| Variantes `/v1/browser/places/{id}/billing/...` | Cookie `__Host-qmaps_session` uniquement, origine navigateur autorisée |
| `POST /v1/billing/stripe/webhook` | Corps brut et `Stripe-Signature`; aucune identité utilisateur ni variante navigateur |
| `GET /v1/places/{id}/billing/subscription` | Projection privée propriétaire déjà fournie par 021; aucun identifiant fournisseur exposé |

Les opérations utilisateur acceptent le contexte `?account={id}` de l’API existante et refusent un contexte différent de la session. Elles prennent la fiche dans le chemin, refusent une identité ou une autre référence dans le corps et vérifient le propriétaire avant toute opération fournisseur. Les réponses sont privées et non mises en cache. Une méthode autre que POST est refusée, avec `Allow: POST`.

### Consommateur indépendant et retours

Après vérification du catalogue privé et du profil propriétaire, le panneau de facturation apparaît dans `/compte?onglet=commerces&fiche={id}&mode=gestion`. Il relit la projection de 021 avant de proposer une commande. Checkout et le portail ne démarrent qu’après un clic explicite, avec la fiche dans le chemin et `?account={id}`. Le client vérifie la session QMAPS avant et après la réponse, ignore toute réponse tardive après changement de compte, de fiche ou déconnexion, puis ne navigue que vers l’hôte Stripe correspondant à l’opération.

Le web et l’API peuvent être publiés séparément. La lecture privée d’abonnement annonce `billingJourney: "qmaps-account-v1"` seulement dans le code serveur qui applique ces retours. Sans cette valeur exacte, le panneau conserve le statut lisible et masque Checkout/portail. Ce contrat ne dépend d’aucune variable d’environnement et ne signifie pas que Stripe est configuré.

La même lecture ajoute `canOpenStripePortal` au reçu privé, sans exposer d’identifiant Stripe. Le bouton du portail exige `true`, qui signifie que la ligne de facturation de ce propriétaire contient une référence client admissible au portail. Un dossier manuel, l’absence de la fonction privée 022 ou une ancienne API sans cette valeur n’empêchent pas d’afficher le statut enregistré. Ce booléen ne confirme ni la configuration Stripe ni l’ouverture d’une session.

Le nouveau consommateur envoie aussi `billingJourney: "qmaps-account-v1"` dans chaque POST. L’API actuelle le valide puis le retire avant le cœur; elle l’accepte de manière facultative pour préserver les clients API existants, mais refuse toute valeur différente. Une ancienne API dont le JSON est limité à `plan` ou `{}` refuse ce marqueur avant toute création fournisseur : aucun repli automatique sans marqueur n’est effectué. Le client vérifie enfin le même contrat dans la réponse Checkout/portail avant navigation, ce qui protège aussi contre une réponse de réplique incompatible.

Le serveur choisit le contrat de retour; le navigateur ne fournit aucune URL. Les deux adaptateurs restent distincts :

| Opération | Node, contrat `qmaps-account-v1` | Edge, contrat Classic conservé |
| --- | --- | --- |
| Checkout réussi | `/compte?onglet=commerces&fiche={id}&mode=gestion&facturation=success` | `/merchant/billing?checkout=success` |
| Checkout quitté | Même fiche, `facturation=cancel` | `/merchant/billing/plans?checkout=cancel` |
| Portail | Même fiche, `facturation=portal` | `/merchant/billing` |

Toutes ces routes utilisent l’origine validée côté serveur. Un paramètre de retour ne confirme aucun paiement ni changement d’abonnement : seule la projection privée relue dans PostgreSQL est affichée, avec une commande de rafraîchissement. Un autre compte revenant sur cette URL doit d’abord passer la vérification de propriété existante.

Le contrat Node entre dans l’empreinte persistante de configuration Checkout. L’empreinte historique Classic est conservée. Une tentative ancienne sans réponse confirmée ne peut pas être rejouée sous la même clé Stripe avec de nouveaux retours. Une session connue de l’ancien contrat ne peut être inspectée que pour prouver son expiration ou rapprocher son abonnement terminal selon les gardes existantes; son URL n’est jamais remise au parcours indépendant.

Les composants de ce nouveau parcours et leur graphe d’imports n’utilisent ni le SDK ni l’authentification Supabase. Cela ne retire pas les dépendances Classic présentes ailleurs dans l’application et ne migre aucune identité, fiche ou donnée de paiement entre les deux systèmes.

Le corps utilisateur est limité à 32 Kio et le webhook à 256 Kio. Les octets du webhook sont transmis sans analyse ni réécriture JSON avant la vérification cryptographique. La signature précède l’accès au reçu. Cette contrainte suit la [documentation Stripe sur les signatures](https://docs.stripe.com/events/manage-webhook-endpoints#signature-errors); les reprises gardent les paramètres associés à la [clé d’idempotence](https://docs.stripe.com/api/idempotent_requests).

## Permissions et migration 022

`022-node-stripe-billing.sql` assure les prérequis historiques de facturation pour une installation neuve et une mise à niveau d’une base existante. Elle conserve les reçus, réservations, règles de remplacement d’abonnement et protections des états terminaux.

Le login `qmaps_gateway` conserve ses rôles actuels. Il reçoit seulement l’exécution de six fonctions privées : lectures du contexte propriétaire, réservation et attachement Checkout, existence d’un reçu et application atomique de l’événement. Aucun rôle `service_role`, droit `BYPASSRLS` ni accès direct nouveau aux tables de facturation ne lui est accordé. Les fonctions sont définies avec un `search_path` vide, des références qualifiées et des paramètres explicites; les rôles client ne peuvent pas les appeler.

La santé de l’API vérifie la présence et les droits d’exécution de ces fonctions, sans révéler le schéma. Le vérificateur des images inclut les deux modules communs copiés dans l’image Node; l’adaptateur Supabase n’est pas copié avec eux.

## Configuration de préproduction

Compose laisse toutes les valeurs Stripe vides par défaut. En l’absence de configuration, les opérations authentifiées renvoient une indisponibilité; aucun fournisseur n’est appelé. Le code ne permet pas de rediriger Stripe vers un faux fournisseur par une variable d’environnement.

| Variable | Configuration attendue après confirmation de l’environnement isolé |
| --- | --- |
| `QMAPS_BROWSER_ORIGINS` | Liste séparée par des virgules d’origines HTTPS exactes de cette installation, sans chemin. Elle remplace les trois origines publiques par défaut. Une liste explicite mal formée est refusée entièrement. |
| `QMAPS_ALLOWED_RETURN_ORIGINS` | Origine HTTPS de retour autorisée pour Checkout et le portail dans ce même environnement |
| `QMAPS_STRIPE_SANDBOX_ONLY` | `true` pour la préproduction Sandbox autorisée |
| `STRIPE_SECRET_KEY` | Clé serveur test du Sandbox QMAPS confirmé, déposée dans les secrets serveur |
| `STRIPE_WEBHOOK_SECRET` | Secret de la destination de ce même Sandbox, pointant vers la route webhook Node |
| `STRIPE_STARTER_PRICE_ID`, `STRIPE_PRO_PRICE_ID`, `STRIPE_PREMIUM_PRICE_ID` | Trois tarifs récurrents actifs et distincts de ce Sandbox |

Les réglages historiques `QMAPS_STRIPE_PRODUCTION_SANDBOX` et `QMAPS_STRIPE_PRODUCTION_SANDBOX_SCOPES` conservent leurs gardes dans le cœur partagé. Cette reprise ne les active pas et ne réaffecte pas la fixture Classic de production à une recette fournisseur.

Avant toute livraison API : identifier la ressource existante, lire son registre SQL, préserver l’image précédente, vérifier une sauvegarde par restauration sur une base distincte et livrer le commit approuvé avec `qmaps-migrate` avant `qmaps-api`. Une publication du frontend ne réalise aucune de ces opérations. Les identités Classic et indépendantes ne sont pas interchangeables; ne pas attribuer implicitement des fiches ou abonnements entre elles.

## Vérification isolée

Le workflow PostgreSQL/API vérifie les droits SQL avec les vrais rôles et exécute le routeur HTTP sur sa pile Docker jetable. Le test HTTP crée ses comptes QMAPS sur cette pile, utilise le vrai SDK pour vérifier des signatures calculées localement et remplace uniquement les opérations réseau du fournisseur. Aucune variable du produit n’active ce fournisseur de test.

Les vérifications portent sur l’identité et la propriété, les origines, le corps signé exact, la répétition d’un Checkout, l’échec atomique après insertion d’un reçu, son nouvel essai, la déduplication, la projection propriétaire, le portail et la révocation des sessions. Le test de faute SQL ajoute puis retire sa contrainte uniquement après identification des conteneurs jetables. Les tests Edge conservent leurs cas de compatibilité et leur vérification de signature hors réseau.

Dans cette même recette sans fournisseur réel, un événement `customer.subscription.deleted` signé localement annule l’abonnement exact après le passage par le portail simulé. La projection propriétaire passe à `canceled`, PostgreSQL conserve un seul reçu terminal après rediffusion et le second marchand garde son abonnement actif. Ni la livraison terminale ni son rejeu ne font d’appel fournisseur.

Si le portail Stripe permet de changer le forfait, le webhook utilise le tarif du seul article de l’abonnement Stripe confirmé lorsque ce tarif désigne un seul forfait QMAPS. Pour un tarif historique ou une liste d’articles incomplète ou ambiguë, les métadonnées de l’abonnement identifié restent la référence. Le reçu `checkout.session.completed` conserve le forfait choisi lors de cette session, y compris après un changement de tarif.

Avant le test avec fournisseur simulé, la CI vérifie aussi le routage dans le conteneur réel de l’API jetable. Six GET sans session, corps ni signature vérifient les refus JSON non mis en cache. Le webhook canonique et les routes Checkout et portail annoncent `405` et `Allow: POST`. L’alias navigateur du webhook reste introuvable. Ces GET ne déclenchent ni vérification de signature, ni Checkout, ni appel à Stripe.

Ces preuves isolées ne remplacent pas un Checkout réel dans le Sandbox confirmé, une livraison signée par Stripe, le rapprochement du reçu persistant, le rejeu fournisseur, le portail et l’annulation. L’acceptation de ces étapes doit rester datée et séparée des résultats CI.

Les tests du consommateur exercent les vrais appels `fetch` de l’adaptateur navigateur avec des réponses isolées : contexte compte/fiche, refus privés, lecture tardive, POST tardif malgré une annulation ignorée, déconnexion, double clic et refus des destinations externes. Les tests du cœur conservent les retours Classic et vérifient l’origine, le propriétaire et les transitions d’une réservation vers le contrat Node. Le test HTTP/PostgreSQL attend désormais les retours Node exacts. Leur réussite locale ou en CI ne prouve aucune disponibilité en production.

## Recette fournisseur Node isolée

Cette recette utilise une installation QMAPS indépendante et son PostgreSQL, avec les migrations 021/022 attestées. Le [guide historique](preproduction-verification-stripe-sandbox.md) décrit le profil Classic/Supabase; ne pas appliquer ses commandes Edge à l’API Node. Son [contrôle SQL de reçu](preproduction-verification-stripe-sandbox.md#vérifier-le-reçu-sandbox) demeure utilisable sur les tables communes, uniquement dans la base isolée confirmée.

Avant d’exécuter la recette, identifier une origine HTTPS isolée autorisée, le Sandbox QMAPS exact, ses trois prix, son portail et sa destination `POST /v1/billing/stripe/webhook` sur la même API. La destination consomme les événements et la version Stripe déjà décrits dans le guide historique. Utiliser deux comptes QMAPS indépendants de recette et leurs fiches autorisées dans cette installation. Un compte Classic n’est pas un substitut. Conserver les réglages Stripe de production inchangés.

1. **Versions et lecture.** Attester le SHA web, le SHA API et le registre SQL de l’installation isolée. Se connecter avec le premier compte et ouvrir sa fiche depuis « Mon commerce ». Dans l’onglet Réseau du navigateur, vérifier le `GET /api/v1/browser/places/{id}/billing/subscription?account={compte}` émis par la page. Attendre une réponse JSON `200` avec le `placeId` exact, le champ `subscription` et `billingJourney: "qmaps-account-v1"`. Une lecture confirmée avec `subscription: null` indique une fiche sans abonnement enregistré. En cas d’erreur, de fiche différente ou de contrat non confirmé, consigner « Bloqué — contrat de facturation Node » et s’arrêter avant l’étape 2. Le marqueur atteste le contrat HTTP. Les vérifications du Sandbox, des tarifs et de la destination restent requises.
2. **Concurrence et retour Checkout.** Avant le premier paiement de test, utiliser la même fiche de recette sans abonnement ni tentative Checkout ouverte. Dans deux onglets du premier compte, envoyer deux demandes simultanées pour le même forfait. Les deux demandes doivent confirmer le même identifiant de session. Si une demande renvoie `409 checkout_in_progress` pendant la création, attendre la confirmation de l’autre demande, puis reprendre explicitement le même forfait sur la même origine. Cette reprise doit donner le même identifiant. Vérifier qu’une seule session correspond à ces demandes dans le Sandbox et consigner son identifiant uniquement dans le journal privé. En cas d’autre erreur ou d’impossibilité de confirmer cette session exacte, consigner l’écart et arrêter avant tout paiement. Vérifier qu’un second forfait est refusé tant que la tentative reste ouverte ou indéterminée. Contrôler le Sandbox, le montant et la périodicité, puis quitter Checkout par le lien de retour. Vérifier l’origine isolée, le contrat Node et la même fiche. Après le retour `cancel`, vérifier que la session est encore ouverte et que le statut privé correspond à la première lecture.
3. **Terminer cette session Checkout.** Reprendre le même forfait sur la même origine. Confirmer l’identifiant de la session observée à l’étape 2 avant de terminer avec un moyen de paiement de test, lorsque cette opération Sandbox est autorisée. Vérifier le retour Node. Attendre la livraison Stripe issue de ce Checkout, son résultat HTTP et le reçu PostgreSQL lié au même événement, compte, fiche et abonnement. Un 2xx, une URL de succès ou un ancien abonnement du même forfait ne suffisent pas.
4. **Rejeu du webhook.** Rediffuser ce même événement depuis le Sandbox. Confirmer la réponse HTTP 200 avec `duplicate: true`, un seul reçu en base et un abonnement inchangé.
5. **Portail et fin d’abonnement.** Après la confirmation du statut privé, ouvrir la gestion Stripe et vérifier le même abonnement. Tester l’annulation Sandbox autorisée, son webhook et la relecture de `cancelAtPeriodEnd` ou du statut terminal. Le portail doit retourner sur la même fiche indépendante. Un nouvel essai Checkout n’est permis par le backend qu’après rapprochement terminal conforme.
6. **Isolation et sortie.** Avec le second compte, vérifier le refus d’accès à la première fiche, à son statut et à ses commandes. Changer de compte pendant une réponse en cours ne doit ouvrir aucune ancienne session Stripe. Déconnecter les sessions et contrôler le refus de leur réutilisation. Consigner les preuves expurgées sans cookies, clés, URL privées Stripe ni identifiants fournisseur publics.

Si la cible, ses accès ou l’autorisation d’une opération Sandbox manquent, cette étape reste non vérifiée. Une configuration ou un fournisseur simulé ne remplace pas ces reçus.

### Reçu du 6 décembre 2026

La [PR #297](https://github.com/takatakca/qmaps/pull/297), head `d4c582c543dff93edd04cd33ea806e1b046f45cf`, a passé les quatre workflows avant fusion : [CI](https://github.com/takatakca/qmaps/actions/runs/47691173708), [PostgreSQL/API](https://github.com/takatakca/qmaps/actions/runs/47691173748), [parcours marchand/visiteur](https://github.com/takatakca/qmaps/actions/runs/47691173651) et [Edge Deno](https://github.com/takatakca/qmaps/actions/runs/47691173645). Le test HTTP, le test SQL et la mise à niveau/retour arrière ont été exécutés sur PostgreSQL jetable; les signatures ont été vérifiées avec le vrai SDK Stripe et un transport fournisseur simulé. Détails et portée dans le [rapport du 6 décembre](qmaps-production-verification-2026-12-06.md#port-stripe-node-intégré--preuves-de-recette-isolée).

Cette validation inclut la migration 022 sur la pile CI. Son application dans la base de production n’a pas été vérifiée et n’est pas déduite du résultat CI ou du manifeste web.
