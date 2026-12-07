# QMAPS — écart Classic / API indépendante au 7 décembre 2026

**Auteur : ChatGPT — coordination Taktak.**  
**Nature de la preuve : lecture de code et de documentation, sans exécution.**  
**Révision examinée : `8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396`.**

## Portée et statut

Cette note conserve une relève de travail. Elle ne constitue ni une recette de production, ni une preuve de migration des données, ni une acceptation « zéro Supabase ».

La candidature Billing reconstruite signalée sous `a0fdd710` est distincte de la révision examinée. Cette analyse n'en vérifie pas le contenu, la CI, la fusion ou le déploiement. Son ajout au candidat Billing documente le reliquat ; il ne signifie pas que ce candidat livre la fiche complète.

Aucun code, SQL ou test n'a été modifié ou exécuté pour cette analyse. Aucun nouveau contrôle live n'a été effectué. Le prochain lot de fiche reste **du code à réaliser**, et ne doit pas être classé comme entièrement bloqué par une connexion du propriétaire. La priorité de coordination reste l'achèvement des candidats Billing et natif en cours. **Le déploiement de production demandé reste limité aux migrations 021/022 ; aucune migration du futur lot fiche n'est autorisée par cette note.**

Toutes les références de source ci-dessous pointent vers le SHA examiné. Les documents historiques qu'elles contiennent ne valent pas vérification de l'état actuel de production.

## 1. Socle propriétaire indépendant à conserver

Dans [server/index.mjs](https://github.com/takatakca/qmaps/blob/8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396/server/index.mjs), le contrat `GET /v1/places/:id/profile?account=:viewer` renvoie uniquement `id`, `name` et `description`. Il exige une identité authentifiée, vérifie le contexte de compte et limite la lecture à `businesses.owner_user_id`.

Le `PUT` de cette route accepte uniquement `name`, `description` et `expected`. Les autres clés sont refusées. Une modification intentionnelle du nom est bornée à 512 caractères et refuse les caractères de contrôle ; une description modifiée est bornée à 2 000 caractères. Le corps de cette route est borné à 32 768 octets pour transporter les valeurs et leur version attendue.

| Migration lue intégralement | Fonction conservée |
| --- | --- |
| [008-owner-place-profile.sql](https://github.com/takatakca/qmaps/blob/8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396/server/db/upgrades/008-owner-place-profile.sql) | Édition du nom et de la description, sur la fiche du propriétaire courant. Aucun transfert, géocodage, changement de vérification ou de publication. |
| [010-owner-place-profile-revision.sql](https://github.com/takatakca/qmaps/blob/8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396/server/db/upgrades/010-owner-place-profile-revision.sql) | Verrou de ligne et comparaison exacte de la version attendue avant écriture. Ancienne fonction à trois arguments conservée pour les clients antérieurs. |
| [016-owner-place-profile-preserve-description.sql](https://github.com/takatakca/qmaps/blob/8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396/server/db/upgrades/016-owner-place-profile-preserve-description.sql) | Redéfinit la fonction gardée : modifier le nom ne renormalise pas une description héritée inchangée, même si elle ne satisfait plus les nouvelles limites. |
| [020-owner-description-preserve-name.sql](https://github.com/takatakca/qmaps/blob/8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396/server/db/upgrades/020-owner-description-preserve-name.sql) | Autorise une modification de description seule tout en conservant le nom intégralement ; la comparaison exacte sous verrou reste exigée. |

Un conflit produit `P4090`, traduit par la route en HTTP 409. Les fonctions utilisent `SECURITY DEFINER`, `search_path=''`, `auth.uid()` et un droit `EXECUTE` limité à `authenticated`. Le futur lot doit conserver ces frontières, sans accorder un droit général d'UPDATE ni modifier une attribution de propriété.

[OwnedPlaceProfile.tsx](https://github.com/takatakca/qmaps/blob/8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396/src/components/account/OwnedPlaceProfile.tsx) contient déjà le brouillon, la détection de conflit, la garde de changement de compte, la vérification du reçu et la relecture après une réponse ambiguë. L'extension de fiche doit reprendre ces mécanismes et conserver les valeurs héritées non modifiées.

## 2. Delta exact des neuf modales Classic

[MerchantBusinessInfo.tsx](https://github.com/takatakca/qmaps/blob/8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396/src/pages/MerchantBusinessInfo.tsx) lit encore les commerces par `useAuth` et Supabase, puis ouvre neuf modales. Les entrées Photos et Menu conduisent à des éditeurs distincts.

| Modale Classic | Données concernées | Delta et comportement à préserver |
| --- | --- | --- |
| [EditBasicInfoModal](https://github.com/takatakca/qmaps/blob/8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396/src/components/merchant/info/EditBasicInfoModal.tsx) | `name`, `phone`, `website` | Le nom existe déjà côté indépendant ; ajouter téléphone et site. Conserver la validation/normalisation du site et les valeurs facultatives à `null`. Le menu reste dans son éditeur dédié. |
| [EditAddressModal](https://github.com/takatakca/qmaps/blob/8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396/src/components/merchant/info/EditAddressModal.tsx) | `address`, `city`, `region`, `postal_code`, effet sur `latitude`/`longitude` | Ajouter le contrat d'adresse. Un déplacement réel retire les anciennes coordonnées ; une correction de forme ou un complément d'unité ne déplace pas automatiquement l'entrée. Aucun nouveau repère n'est inventé. |
| [EditCategoryModal](https://github.com/takatakca/qmaps/blob/8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396/src/components/merchant/info/EditCategoryModal.tsx) | Catalogue actif `categories` et liens `business_categories.category_id` | Ajouter lecture et édition des associations du propriétaire. Préserver la sélection en cas d'échec et vérifier l'ensemble réellement enregistré ; un contrat transactionnel indépendant évitera les modifications partielles. |
| [EditHoursModal](https://github.com/takatakca/qmaps/blob/8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396/src/components/merchant/info/EditHoursModal.tsx) | `hours_json` et résumé `hours` | Ajouter la sauvegarde cohérente des sept jours, fermetures, jusqu'à deux plages et passages à minuit. |
| [EditSpecialHoursModal](https://github.com/takatakca/qmaps/blob/8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396/src/components/merchant/info/EditSpecialHoursModal.tsx) | `special_hours` | Ajouter les exceptions par date : fermeture, plages et note. Elles remplacent les heures hebdomadaires pour la date concernée. |
| [EditSpecialtiesModal](https://github.com/takatakca/qmaps/blob/8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396/src/components/merchant/info/EditSpecialtiesModal.tsx) | `description` | Ce champ existe déjà côté indépendant. « Spécialités » est une présentation de la même description, pas une nouvelle donnée à créer. La modale Classic possède sa propre limite de 1 500 caractères, distincte du contrat indépendant de 2 000. |
| [EditHistoryModal](https://github.com/takatakca/qmaps/blob/8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396/src/components/merchant/info/EditHistoryModal.tsx) | `founding_year`, `business_history` | Ajouter les champs facultatifs ; l'interface actuelle borne l'histoire à 2 000 caractères et l'année entre 1000 et l'année courante. La validation serveur devra être explicite. |
| [EditAmenitiesModal](https://github.com/takatakca/qmaps/blob/8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396/src/components/merchant/info/EditAmenitiesModal.tsx) | `attributes.boolean`, `attributes.single`, `attributes.multi` et projection `amenities` | Ajouter l'édition gardée des seules données de commodités, le reçu exact et la relecture après résultat ambigu. Préserver les autres clés d'`attributes`. |
| [EditAttributesModal](https://github.com/takatakca/qmaps/blob/8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396/src/components/merchant/info/EditAttributesModal.tsx) | `payment_methods`, `languages`, `accessibility` | Ajouter les listes de choix et un reçu indépendant vérifiable, avec validation des nouvelles écritures. |

### Risque concret : attributs et provenance

La modale Classic des commodités remplace actuellement tout `attributes` par sa projection `boolean/single/multi`. Or [la lecture publique indépendante](https://github.com/takatakca/qmaps/blob/8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396/server/index.mjs) extrait également `attributes.qmaps_directory_import` pour la provenance de l'annuaire.

Recopier cet UPDATE tel quel risquerait donc d'effacer des métadonnées de provenance. Le futur contrat doit autoriser seulement les sous-clés métier nécessaires, préserver les clés réservées et refuser leur modification par le client.

### Logique réutilisable et limite de réutilisation

Les helpers [businessWebsite](https://github.com/takatakca/qmaps/blob/8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396/src/lib/businessWebsite.ts), [businessHours](https://github.com/takatakca/qmaps/blob/8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396/src/lib/businessHours.ts) et [businessAttributes](https://github.com/takatakca/qmaps/blob/8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396/src/lib/businessAttributes.ts) contiennent déjà normalisation, présentation et structures de données.

Ils peuvent être réutilisés ou extraits vers une implémentation partagée appropriée. Les parseurs d'heures récupèrent cependant certaines données imparfaites : ce comportement de lecture ne remplace pas une validation stricte des nouvelles écritures serveur. Préserver une valeur héritée intacte et accepter une nouvelle valeur invalide sont deux décisions différentes.

## 3. Avis : moteur indépendant déjà présent, consommateur Classic restant

[OwnedReviews.tsx](https://github.com/takatakca/qmaps/blob/8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396/src/components/account/OwnedReviews.tsx) fournit déjà :

- lecture des avis ;
- création, modification et retrait de son propre avis ;
- réponse du propriétaire ;
- garde de contexte de compte, validation des reçus et relecture après une réponse ambiguë.

[server/index.mjs](https://github.com/takatakca/qmaps/blob/8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396/server/index.mjs) expose déjà `PUT /v1/places/:place/reviews/:review/reply`. La fonction [qmaps_publish_owner_reply dans SQL001](https://github.com/takatakca/qmaps/blob/8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396/server/db/upgrades/001-reviews.sql) vérifie le propriétaire courant, la fiche active, l'appartenance de l'avis à cette fiche, sa visibilité `visible/trusted` et une réponse de 1 à 2 000 caractères. La route renvoie 204 après confirmation SQL. Le serveur exige aussi l'acceptation des conditions de publication pour cette écriture.

Le composant [MerchantReviews.tsx](https://github.com/takatakca/qmaps/blob/8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396/src/components/merchant/MerchantReviews.tsx) appelle encore l'Edge Function Classic `merchant-reply-review`.

Le reliquat est le raccordement du parcours marchand et, séparément, la reprise des avis avec leurs identités et attributions. Il n'est pas nécessaire de reconstruire un moteur de réponse indépendant.

## 4. Galerie : capacités existantes et écarts de données

[OwnedGallery.tsx](https://github.com/takatakca/qmaps/blob/8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396/src/components/account/OwnedGallery.tsx), [server/gallery.mjs](https://github.com/takatakca/qmaps/blob/8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396/server/gallery.mjs) et [server/index.mjs](https://github.com/takatakca/qmaps/blob/8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396/server/index.mjs) fournissent déjà :

- photos JPEG/PNG, envoi limité à 3 Mio, quota de 20 Mio par utilisateur ;
- octets stockés dans `qmaps_private.media`, sans Supabase Storage ;
- pagination et distinction commerce/visiteur ;
- choix de couverture pour une photo appartenant au propriétaire du commerce ;
- retrait de ses propres photos et signalement de celles d'autrui ;
- validation du reçu d'envoi et relecture avant toute répétition ambiguë.

Les lectures/publications de cette galerie visent des fiches actives. Le marchand ne reçoit pas un droit de suppression des photos d'un autre utilisateur.

| Source Classic à reprendre | Écart avec cette galerie |
| --- | --- |
| [MerchantPhotos.tsx](https://github.com/takatakca/qmaps/blob/8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396/src/pages/MerchantPhotos.tsx) | URLs historiques dans `businesses.photos`, ajout par URL, ordre manuel et première photo ; téléversement dans le bucket `photos`. L'intitulé « Photos & Vidéos » ne prouve pas à lui seul un éditeur vidéo : le sélecteur de cette page accepte `image/*`. |
| [BusinessMediaUploader.tsx](https://github.com/takatakca/qmaps/blob/8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396/src/components/media/BusinessMediaUploader.tsx) | Médias dans Storage avec lignes `business_photos` ou `review_photos`, légendes et plusieurs formats d'image/vidéo. |
| Fiches privées et brouillons | Leur besoin de galerie doit être traité explicitement ; le filtre actuel indépendant exige une fiche active. |

Le remplacement de Storage exige donc une décision et une reprise vérifiée des objets, URLs, auteurs, rattachements, légendes, types et ordre. Une galerie indépendante existante ne démontre pas cette migration.

## 5. Prochain lot cohérent proposé, non commencé

Le lot proposé étend la fiche propriétaire indépendante aux données des neuf modales, sur une fiche déjà attribuée à une identité QMAPS réelle. Il ne réalise pas une correspondance implicite entre comptes Classic et QMAPS.

1. **Lecture et contrat.** Ajouter une projection explicite des champs et des associations. Définir des écritures par section avec version attendue et reçu exact, tout en conservant le contrat nom/description des anciens clients.
2. **SQL additif.** Introduire, dans une migration ultérieure dont le numéro reste à réserver, des opérations étroites avec verrou, contrôle du propriétaire courant et droits d'exécution limités. Préserver les champs inchangés et les métadonnées réservées. Les catégories doivent évoluer atomiquement.
3. **Validation.** Valider les nouvelles valeurs serveur par champ ; synchroniser `hours_json` et son résumé ; traiter les horaires spéciaux et les dates ; appliquer la règle adresse/ancien repère. Ne pas donner au client la modification de propriété, vérification, publication, notes agrégées ou provenance.
4. **Interface existante.** Étendre `OwnedPlaceProfile` et réutiliser des formulaires dont le transport et l'identité sont explicitement injectés. Ne pas importer implicitement `useAuth` ou le client Supabase dans le parcours indépendant.
5. **Lecture publique.** Raccorder l'affichage correspondant. [PublicOwnedListing.tsx](https://github.com/takatakca/qmaps/blob/8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396/src/components/business/PublicOwnedListing.tsx) ne présente pas encore l'ensemble de ces informations ; une sauvegarde propriétaire seule ne termine pas le parcours.
6. **Recette future.** Vérifier les critères ci-dessous en environnement isolé, puis produire une preuve live lors d'un déploiement distinct autorisé.

### Critères à couvrir lors de l'implémentation

- Propriétaire, autre compte et anonyme ; refus après transfert d'attribution ou changement de compte.
- Conflit concurrent, version exacte sous verrou et absence d'écrasement silencieux.
- Valeurs héritées conservées si non modifiées ; comportement explicite des champs omis, vides et `null`.
- Rejet des clés et sous-clés réservées ; conservation de `qmaps_directory_import` et de toute provenance hors périmètre.
- Cohérence des associations de catégories et absence de résultat partiel.
- Cohérence adresse/repère, horaires hebdomadaires/spéciaux, fermeture et passage à minuit.
- Reçu incomplet ou réponse perdue : brouillon conservé, relecture du résultat, absence de répétition aveugle.
- Persistance après reconnexion et rendu public des valeurs réellement enregistrées.
- Compatibilité des clients existants nom/description, sans régression des protections 008/010/016/020.

Ce sont des critères proposés, **pas des tests exécutés ou réussis par cette analyse**.

## 6. Données, identités et services à ne pas retirer

Les notes [yelp-parcours.md](https://github.com/takatakca/qmaps/blob/8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396/docs/yelp-parcours.md), [TASK_QUEUE.md](https://github.com/takatakca/qmaps/blob/8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396/docs/TASK_QUEUE.md) et [verification-authentifiee-qmaps.md](https://github.com/takatakca/qmaps/blob/8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396/docs/verification-authentifiee-qmaps.md) maintiennent des exigences de parcours, de propriété et de confidentialité au-delà de la seule fiche.

Avant une migration ou un arrêt de services, inventorier et conserver au minimum :

| Ensemble | Ce qui doit rester attribué et vérifiable |
| --- | --- |
| Identités et autorisations | Comptes, profils, rôles, propriétaires courants, demandes de revendication et décisions. Aucun UUID Classic ne vaut identité QMAPS par simple égalité supposée. |
| Catalogue | Fiches, catégories, services, coordonnées et leur validité, heures, menu, mises en avant et appels à l'action. |
| Provenance | Sources, licences, références et métadonnées d'import, dont `qmaps_directory_import`. |
| Contenu communautaire | Avis, réponses, médias, auteurs, rattachements aux fiches/avis, visibilité et modération. |
| Relations et données privées | Favoris/préférences, collections, conversations, réservations ou files d'attente et isolation entre comptes. |
| Facturation | Attributions aux fiches, références fournisseur, abonnements, réservations et reçus d'événements nécessaires à l'idempotence. Aucun secret ne doit figurer dans les preuves publiques. |

Aucun mécanisme exécutable de correspondance complète Classic → identité QMAPS n'a été établi dans les guides de migration lus pour cette relève. Cette absence de preuve documentaire ne signifie pas qu'une correspondance peut être improvisée ou qu'aucun travail parallèle n'existe.

Les consommateurs Classic observés utilisent encore l'authentification GoTrue, PostgREST, Storage et des Edge Functions via la pile Classic. Ne pas retirer ces services ou leur passerelle avant d'avoir migré leurs consommateurs et données, puis vérifié la parité et l'isolation. L'accès opérateur Studio relève d'un inventaire d'exploitation séparé. Source d'architecture : [ops/self-host/README.md](https://github.com/takatakca/qmaps/blob/8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396/ops/self-host/README.md).

La pile PostgreSQL/Node indépendante conserve aussi des schémas SQL locaux nommés `auth` et `storage` pour les références et règles historiques. Ils ne constituent pas, à eux seuls, un service Supabase actif et ne doivent pas être supprimés sur la seule base de leur nom. Source : [server/README.md](https://github.com/takatakca/qmaps/blob/8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396/server/README.md). De même, la localisation d'un module JavaScript pur sous `supabase/functions/_shared/` ne suffit pas à démontrer une dépendance d'exécution à Supabase.

## 7. Distinguer code restant, accès et acceptation

| Catégorie | Statut de cette relève |
| --- | --- |
| Code encore à réaliser | Contrat complet de fiche, migration additive future, formulaires indépendants, projection publique et écarts de galerie. Réalisable sans connexion propriétaire dans un environnement de développement accessible. |
| Migration à spécifier | Correspondance des identités/attributions et reprise des données/médias. Nécessite inventaire, plan de conservation et recettes ; ne se résume pas à obtenir une connexion. |
| Accès et opérations | Déploiement API, lecture du registre réel, migrations 021/022 demandées, préparation de la cible isolée Stripe, comptes/attributions de recette et distributions natives relèvent des autres lots. Cette note ne les vérifie pas. |
| Acceptation live | Parcours propriétaire/admin positifs, parcours complets, Stripe Sandbox et distributions doivent conserver leurs preuves propres. Une CI ou cette lecture de code ne remplace pas ces reçus. |

**Conclusion de relève :** la fiche complète et le retrait final de Classic restent ouverts. Les socles indépendants de profil, avis/réponses et galerie sont à réutiliser. L'achèvement global ne peut pas être déclaré sur la base de cette note.
