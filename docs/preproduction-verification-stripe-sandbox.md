# QMAPS — Recette Stripe en préproduction

Cette recette valide un abonnement marchand de test, son suivi par webhook et sa gestion dans le portail Stripe. Utiliser exclusivement un [Stripe Sandbox](https://docs.stripe.com/sandboxes) dédié à QMAPS et un environnement de préproduction isolé.

**Profil de ce guide : Classic/Supabase.** Pour le parcours dans `/compte` avec session QMAPS et API Node, utiliser la [recette Node isolée](stripe-independent-api.md#recette-fournisseur-node-isolée), ses routes et ses retours. Les identités et les cibles de ces deux profils ne sont pas interchangeables.

## Confirmer les accès et le périmètre

- Identifier dans le Dashboard Stripe le compte QMAPS et le Sandbox autorisé. Confirmer que les tarifs et la destination du webhook appartiennent à ce même Sandbox.
- Confirmer l’origine HTTPS de préproduction, le projet Supabase qui alimente son interface de facturation, et le commit QMAPS déployé. Utiliser un marchand de recette rattaché à une seule fiche de test et sans abonnement préexistant dans ce projet.
- À défaut de confirmation de l’un de ces éléments, consigner « Bloqué » avec l’accès manquant. Arrêter avant de déployer une fonction, de créer une session Checkout ou de déclencher un webhook. Garder le Dashboard en mode Sandbox pendant toute la recette et utiliser uniquement des moyens de paiement publics de test. [Cartes de test Stripe](https://docs.stripe.com/testing#cards)

## Configurer la préproduction

Préparer le projet de préproduction vérifié. Appliquer la migration [qui réserve les reçus Stripe au service](../supabase/migrations/20261126080026_protect_stripe_billing_receipts.sql). Avant d’appliquer la [migration de transaction Stripe](../supabase/migrations/20261127040944_apply_stripe_billing_event.sql), contrôler l’unicité des reçus déjà présents dans cette même base, sans exporter d’identifiants.

```sql
select count(*) as groupes_de_doublons
from (
  select provider_event_id
  from public.merchant_billing_events
  where provider = 'stripe' and provider_event_id is not null
  group by provider_event_id
  having count(*) > 1
) as doublons;
```

S’il existe des doublons, bloquer cette mise à jour et préserver l’historique pour une réconciliation distincte. Si le résultat est zéro, appliquer la migration et le [correctif de remplacement d’abonnement](../supabase/migrations/20261201023523_guard_replaced_stripe_subscription.sql), puis appliquer la [migration de protection d’un état terminal confirmé](../supabase/migrations/20261202033623_guard_terminal_stripe_snapshot.sql) et la [migration de réservation d’une première session](../supabase/migrations/20261202043615_reserve_checkout_attempt.sql) avant de déployer `create-merchant-checkout-session`, `create-merchant-billing-portal-session` et `stripe-webhook` depuis le même commit, avant d’activer la livraison Sandbox. Le frontend doit pointer sur ce projet via `VITE_SUPABASE_URL` et sa clé publique `VITE_SUPABASE_PUBLISHABLE_KEY`.

| Variable serveur | Valeur attendue en préproduction |
| --- | --- |
| `STRIPE_SECRET_KEY` | Clé secrète serveur standard ou restreinte du Sandbox QMAPS confirmé. Ne pas utiliser de clé live ou publique. |
| `STRIPE_WEBHOOK_SECRET` | Secret de signature de la destination Sandbox qui pointe vers cette fonction. |
| `STRIPE_STARTER_PRICE_ID`, `STRIPE_PRO_PRICE_ID`, `STRIPE_PREMIUM_PRICE_ID` | Identifiants distincts des tarifs récurrents actifs de ce Sandbox, associés à leurs plans respectifs. Ne pas utiliser de tarif facturé à l’usage (`metered`). Checkout QMAPS utilise une quantité fixe de 1. |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | Variables fournies à l’exécution par le projet Supabase de préproduction. Les deux fonctions de session utilisent la clé anonyme avec le jeton du marchand. Checkout utilise la clé de service uniquement pour la réservation privée après authentification. Le webhook l’utilise pour enregistrer les reçus. |
| `QMAPS_ALLOWED_RETURN_ORIGINS` | Origine HTTPS exacte de la préproduction, sans chemin. Si plusieurs origines autorisées sont nécessaires, les séparer par des virgules. Une origine navigateur non autorisée bloque l’ouverture de Checkout ou du portail, sans générer de retour vers la production. |
| `QMAPS_STRIPE_SANDBOX_ONLY` | Définir à `true` uniquement sur le projet isolé confirmé. Les trois fonctions refusent alors une clé qui n’est pas du mode test. Checkout et le portail exigent un en-tête `Origin` explicitement autorisé et n’utilisent jamais les domaines de production `qmaps.ca`, `www.qmaps.ca` ou `qmaps.takatak.ca`. Sans ce réglage, les origines existantes ne changent pas. |

Déposer les valeurs sensibles dans les secrets serveur de préproduction. Dans les tickets, captures et journaux, noter uniquement si chaque variable est configurée. Écarter les clés, secrets de signature, jetons, cookies, en-têtes d’autorisation, URL de sessions Stripe et données de carte.

Avant le premier Checkout, si la clé du Sandbox est **restreinte**, vérifier dans ce même Sandbox qu’elle peut lire les tarifs et les abonnements, lire et créer les sessions Checkout et créer les sessions du portail client. Pour Stripe, le droit d’écriture inclut la lecture de la même ressource. Une clé secrète standard ne nécessite pas ce contrôle de droits par ressource. Si un droit requis ne peut pas être confirmé, noter `Bloqué` et arrêter avant de réserver une tentative Checkout. Consigner seulement le résultat du contrôle, jamais la clé. [Droits des clés restreintes Stripe](https://docs.stripe.com/keys/restricted-api-keys#review-the-secret-keys-api-usage)

Dans Stripe Sandbox, configurer une destination webhook vers `/functions/v1/stripe-webhook` sur l’hôte du projet de préproduction et activer le portail client du Sandbox. La configuration QMAPS définit `verify_jwt = false` pour ce webhook, qui vérifie la signature Stripe. Les fonctions Checkout et portail exigent une session Supabase valide et vérifient la propriété de la fiche. [Configuration des fonctions](../supabase/config.toml)

Si un événement signé ne correspond pas au mode test ou live de la clé API Stripe configurée, le webhook renvoie `503` (`provider_mode_mismatch`) sans enregistrer de reçu. Vérifier alors que la clé et la destination correspondent au même Sandbox QMAPS. Un mode test cohérent ne confirme pas à lui seul le compte ni le Sandbox ciblé.

Configurer la version d’API de la destination pour correspondre à celle utilisée par les fonctions (`2024-06-20`). Abonner la destination aux événements consommés par le code.

- `checkout.session.completed`
- `customer.subscription.created`
- `customer.subscription.updated`
- `customer.subscription.deleted`
- `invoice.payment_succeeded`
- `invoice.payment_failed`

Une destination déjà abonnée à `invoice.paid` peut aussi enregistrer ce reçu. Si Stripe livre `invoice.paid` et `invoice.payment_succeeded` pour la même facture, l’historique contient deux événements Stripe distincts, pas deux paiements. La rediffusion du même identifiant d’événement reste dédupliquée et ces événements de facture ne modifient pas l’abonnement.

Si la destination reçoit `customer.subscription.paused` ou `customer.subscription.resumed`, le webhook conserve le type reçu et relit l’état actuel de l’abonnement. Une pause réversible ne confirme pas une résiliation. Ces événements concernent l’état de l’abonnement, pas la simple pause des encaissements.

## Exécuter la recette

1. **Annulation Checkout.** Se connecter comme marchand de recette et ouvrir `/merchant/billing/plans` en préproduction. Choisir un plan et vérifier que Stripe affiche le Sandbox attendu ainsi que le tarif et la périodicité configurés. Quitter Checkout avec son lien de retour. Vérifier le retour sur l’origine de préproduction, à `/merchant/billing/plans?checkout=cancel`, et confirmer que le plan gratuit est inchangé.
2. **Abonnement.** Relancer Checkout depuis la même fiche et terminer le parcours avec une carte de test. Vérifier le retour sur cette même origine à `/merchant/billing?checkout=success`. Recharger la facturation après la livraison du webhook et vérifier le plan choisi. Un retour sur un domaine de production signale une configuration d’origine à corriger.
3. **Persistance et preuve Stripe.** Dans Stripe Sandbox, ouvrir la livraison de `checkout.session.completed` issue de l’abonnement et vérifier son code 2xx. Dans la base de préproduction, vérifier le plan et le statut dans `merchant_subscriptions`, puis le reçu portant le même identifiant d’événement et la même fiche dans `merchant_billing_events`. Utiliser la requête de préproduction ci-dessous. Un 2xx seul ne prouve pas que le reçu existe. Une livraison générique qui ne porte pas les métadonnées QMAPS ne remplace pas celle créée par Checkout. [Vérifier le reçu Sandbox](#vérifier-le-reçu-sandbox)
4. **Rediffusion.** Une fois le reçu confirmé, renvoyer ce même événement depuis Stripe Sandbox. Confirmer la réponse 200 avec `duplicate: true`, un seul reçu pour cet identifiant et un abonnement inchangé. En base, la même transaction enregistre le reçu et toute mise à jour d’abonnement pour un événement donné, même en cas de rediffusion simultanée de ce même identifiant. Les tests locaux couvrent aussi l’échec de cette transaction, qui ne laisse pas de reçu empêchant une nouvelle tentative. Cela ne détermine pas l’ordre de deux événements différents. [Tests du webhook](../src/test/stripeBillingHandlers.test.ts) · [Livraison des webhooks Stripe](https://docs.stripe.com/webhooks)
5. **Abonnement déjà en cours, portail et annulation.** Avec l’abonnement de recette reconnu en base, essayer de choisir un autre plan. L’application doit revenir à la facturation et aucun nouveau Checkout ne doit s’ouvrir. Depuis `/merchant/billing`, ouvrir « Gérer l’abonnement » et vérifier que le portail Sandbox présente le même abonnement. L’annuler suivant la configuration du portail. Après livraison du webhook de souscription, vérifier `cancel_at_period_end` ou `status = canceled`, selon le mode d’annulation, dans Supabase et dans l’interface QMAPS. Une annulation programmée ne rend pas encore l’abonnement terminal. Après une annulation effective confirmée, vérifier qu’un nouveau Checkout peut s’ouvrir, puis le quitter sans payer.
6. **Isolation.** Depuis une autre session marchande de test, vérifier que les données de facturation de la première fiche sont inaccessibles. En PostgreSQL jetable, les tests vérifient dans les deux sens que chaque marchand voit son propre abonnement et son reçu, jamais ceux de l’autre. Ils vérifient aussi que les rôles applicatifs ne peuvent pas créer de reçus Stripe et que les écritures manuelles autorisées restent possibles. Cette recette locale ne remplace pas le contrôle en préproduction. [Tests des droits sur les reçus](../server/test/billing-receipts.sql)

Le test automatisé simule aussi une première livraison active reçue après l’annulation du même abonnement. Le webhook relit l’état actuel chez Stripe et l’abonnement reste annulé. Si cette lecture échoue, le webhook renvoie 500 sans enregistrer de reçu, pour permettre une nouvelle livraison. Le tarif actif récurrent doit être confirmé avant de réserver une tentative. Un rejet de création dont l’issue reste incertaine ne libère pas la réservation. Un test PostgreSQL complémentaire vérifie qu’un événement tardif d’annulation ou d’expiration de l’ancien abonnement conserve son reçu sans écraser l’abonnement de remplacement déjà suivi. Il ne prouve pas l’ordre de tous les événements distincts ni une livraison en Stripe Sandbox. [Tests du webhook](../src/test/stripeBillingHandlers.test.ts)

Le test PostgreSQL couvre aussi un même abonnement dont un instantané relu avant l’annulation ou l’expiration terminale n’arrive qu’après. Le reçu tardif est conservé sans modifier l’abonnement. La migration ne déduit aucun état terminal des anciennes lignes et ne bloque pas la reprise après une pause. La signature du RPC reste identique. Un webhook déjà déployé qui envoie le statut Stripe brut peut continuer à l’appeler. Ce contrôle ne prouve pas l’ordre des autres transitions Stripe.

La réservation protège aussi la première création de Checkout entre deux processus Edge. Avant d’activer le nouveau traitement dans le Sandbox, confirmer qu’aucune ancienne session des fonctions précédentes n’est encore ouverte ou en cours de rapprochement. Elles n’ont pas été réservées rétroactivement.

Dans deux onglets du même marchand de recette, demander le même forfait avant tout paiement. Les deux demandes ne doivent pas créer deux sessions. Confirmer une seule session ouverte pour cette fiche et ce forfait dans le Sandbox. Un autre forfait doit être refusé tant que la première session reste ouverte ou indéterminée. Le retour `checkout=cancel` n’expire pas la session. Reprendre le forfait initial sur la même origine ou attendre l’expiration confirmée par Stripe.

La session réservée a une échéance absolue immuable de 23 heures. Si la réponse de création se perd, Checkout peut rejouer exactement la même tentative avec la même clé Stripe avant la limite enregistrée, 35 minutes avant cette échéance. Une session déjà identifiée n’est reprise que si Stripe la confirme ouverte et conforme au forfait, tarif et retour d’origine. Si l’issue reste inconnue après la limite, ne pas créer une autre session. Rapprocher la tentative dans le Sandbox et demander l’assistance QMAPS si elle reste ambiguë.

Après un changement de clé API ou un transfert de fiche, ne jamais reprendre la session précédente. La remplacer est permis si Stripe confirme l’expiration de cette session exacte. Après une rotation de clé dans le même compte Stripe, le même propriétaire peut aussi repartir si la session exacte est retrouvée comme terminée, que son abonnement est déjà rapproché dans QMAPS et que Stripe confirme que cet abonnement exact est terminal. Un transfert de fiche ne permet pas ce remplacement pour une session terminée. Si la session est inconnue ou inaccessible avec la nouvelle clé, aucun nouveau Checkout ne doit être ouvert. Les tests Edge simulent ces transitions. La preuve du fournisseur se fait uniquement dans le Sandbox autorisé.

Pour distinguer les deux états d’annulation dans QMAPS, vérifier que l’annulation programmée laisse « Plan actuel » et « annulation prévue ». Quand le statut enregistré passe à `canceled`, le tableau marchand indique « Abonnement inactif » et la facturation indique « Dernier abonnement », sans période en cours. Vérifier l’historique et le lien « Voir les plans ». Si le client Stripe est enregistré, vérifier que le bouton du portail est toujours visible et ouvre le portail Sandbox configuré.

## Vérifier le reçu Sandbox

Après avoir confirmé le projet isolé, exécuter cette lecture **uniquement dans la base de préproduction**. Remplacer les identifiants par ceux de la fiche et du marchand de recette. Copier l’identifiant de l’événement Stripe `checkout.session.completed` de cette recette et l’identifiant d’abonnement `data.object.subscription` de ce même événement. Choisir le plan attendu.

```sql
with recette as (
  select '<fiche_de_recette>'::uuid as fiche,
         '<marchand_de_recette>'::uuid as marchand,
         '<evenement_checkout_sandbox>'::text as evenement,
         '<abonnement_de_ce_checkout_sandbox>'::text as abonnement,
         '<starter_pro_ou_premium>'::text as plan
)
select
  (select count(*) from public.merchant_billing_events e
    where e.business_id = r.fiche and e.user_id = r.marchand
      and e.provider = 'stripe' and e.provider_event_id = r.evenement
      and e.event_type = 'checkout.session.completed' and e.metadata->>'plan' = r.plan
  ) as recus_checkout,
  exists (select 1 from public.merchant_subscriptions s
    where s.business_id = r.fiche and s.user_id = r.marchand
      and s.provider = 'stripe' and s.plan = r.plan and s.status in ('active', 'trialing')
      and s.provider_subscription_id = r.abonnement
      and nullif(btrim(s.provider_subscription_id), '') is not null
  ) as plan_stripe_enregistre
from recette r;
```

Attendre un seul reçu et la confirmation de l’abonnement issu de ce Checkout avant de valider l’étape 3. Un abonnement antérieur du même forfait ne suffit pas. Ces deux résultats ne contiennent ni données client ni identifiants Stripe. Après rediffusion du même événement, le nombre de reçus doit rester à un et l’état de cet abonnement doit rester inchangé.

## Consigner les résultats et nettoyer

Pour chaque contrôle, consigner « Réussi », « Échec » ou « Bloqué », l’heure, le commit, le nom du Sandbox, l’origine de préproduction et la preuve correspondante. Pour le webhook, noter le type d’événement, le code HTTP et le résultat des lectures SQL en limitant les données à la fiche de test. Les identifiants de corrélation complets restent dans le journal privé de recette.

Après la recette, annuler les abonnements actifs créés par cet essai dans le Sandbox et confirmer les livraisons d’annulation avant de retirer les accès temporaires. Inventorier les fixtures créées pour cet essai dans le journal et les retirer selon la politique de rétention du projet de préproduction. Conserver les reçus et preuves nécessaires au suivi.
