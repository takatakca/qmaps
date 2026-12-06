# QMAPS — audit concurrentiel direct : Yelp for Business
Date : 2026-12-06
Auteur : Taktak
Périmètre : un seul concurrent direct, Yelp for Business. Analyse documentaire des fonctions publiquement décrites par Yelp et comparaison avec la matrice QMAPS déjà versionnée dans `docs/spec-interface-yelp-reference.md` et `docs/yelp-parcours.md`. Ce document ne prétend pas à une nouvelle session authentifiée sur Yelp.

## Fonctions concurrentes confirmées

1. **Analytics d'engagement et de leads.** L'API officielle Yelp Reporting expose des métriques de vues, appels, directions/cartes, clics web, photos, favoris, messages, apparitions en recherche, réservations, liste d'attente, temps médian de réponse et taux de réponse. Les données sont agrégées quotidiennement et les métriques de base sont généralement complètes le lendemain. Source : https://docs.developer.yelp.com/docs/reporting-api
2. **Gestion mobile des clients.** L'application Yelp for Business indique permettre de répondre aux avis et messages, gérer les photos et consulter les données de leads/engagement. Sources : https://apps.apple.com/ca/app/yelp-for-business-owners/id936983378 et https://play.google.com/store/apps/details?id=com.yelp.android.biz
3. **Smart Lead Reply assisté par IA.** Yelp a annoncé un assistant qui répond immédiatement aux demandes de devis, recueille les détails du projet, qualifie les leads et peut partager un lien de calendrier configuré par le commerçant. L'annonce décrit une disponibilité et un prix limités aux catégories admissibles; ne pas traiter cette annonce comme preuve d'accès universel. Source : https://www.publicnow.com/view/F3F3B666980FF6BB5A6B0C256470B89DC5A89011
4. **Mise en valeur du profil.** Le rapport annuel de Yelp décrit Business Highlights, Portfolio, Logo, Yelp Connect et des profils améliorés comme options de présentation. Source : https://www.sec.gov/Archives/edgar/data/1345016/000134501626000019/yelp-20251231.htm

## Comparaison avec QMAPS — écarts documentés

La matrice QMAPS existante décrit déjà des écrans d'analytics, Inbox, Leads, photos, avis, services et annonces. Mais plusieurs parcours restent hybrides et reposent encore sur les SDK/services Classic; les preuves de migration complète vers l'API PostgreSQL propriétaire et de l'attribution d'événements ne sont pas établies. Le portail QMAPS ne doit donc pas être décrit comme ayant déjà une analytique de leads équivalente à Yelp.

Écarts à combler :
- un dictionnaire stable d'événements first-party, sans collecte de données sensibles inutiles;
- un tableau de bord avec vues de fiche, apparitions de recherche, clics appel/site/itinéraire, messages et demandes, répartis par jour et par canal;
- un entonnoir qui sépare clairement exposition, visite, contact et demande qualifiée, sans gonfler les nombres par doubles clics;
- des métriques de qualité Inbox : temps médian de première réponse, taux de réponse, demandes sans réponse;
- des exports CSV/rapport partageable et une comparaison temporelle (7/30/90 jours);
- une aide IA facultative pour préparer ou qualifier une réponse, mais aucun envoi automatique sans activation explicite du commerçant et sans règles de consentement, journalisation et arrêt manuel.

## Fonction à ajouter à QMAPS : QMAPS Insights + Lead Assist (spécification à livrer)

### QMAPS Insights — priorité haute
- Source d'événements propriétaire dans PostgreSQL; API agrégée tenant-scoped, jamais accès client direct aux tables d'événements.
- Événements minimum : `search_impression`, `profile_view`, `phone_click`, `website_click`, `directions_click`, `message_started`, `lead_submitted`, `booking_requested`, `waitlist_joined`.
- Agrégation par commerce, date, surface (web/Android/iOS) et campagne UTM facultative; déduplication documentée et protection contre bots.
- Vues 7/30/90 jours, tendances, taux de conversion et export CSV; afficher « données partielles » si un canal n'est pas instrumenté.
- Respecter la confidentialité : pas de contenu de message, coordonnées, jetons, identifiants de session ou IP bruts dans les rapports; rétention limitée et agrégation minimale.
- Aucun KPI inventé : un événement ne compte qu'après action réelle, les événements d'essai ne se mélangent jamais aux métriques LIVE.

### Lead Assist — priorité ultérieure
- Assistant qui propose un brouillon, extrait les informations manquantes et prépare un lien de rendez-vous fourni par le commerçant.
- Mode initial « brouillon seulement »; aucune réponse ou relance externe automatique. Activation, langues, règles de qualification, horaires et escalade humaine sous contrôle du commerçant.
- Mesurer délai de réponse et conversion sans utiliser le contenu privé pour publicité ni entraîner des modèles sans consentement approprié.

## Plan d'intégration

1. Inventorier les événements déjà réellement émis par QMAPS et les données analytiques existantes; réutiliser les sources fiables plutôt que créer un second compteur.
2. Concevoir migrations PostgreSQL additives, contraintes d'isolation par propriétaire, endpoints agrégés et règles de rétention.
3. Instrumenter les actions du site et des applications natives, avec événements idempotents et identifiants pseudonymisés.
4. Ajouter les écrans Insights au portail existant; afficher les trous de couverture par canal.
5. Livrer un contrôle d'acceptation sur environnement isolé, puis déployer seulement après sauvegarde et validation LIVE. Ne pas activer une nouvelle collecte ou un envoi automatisé sans consentement/autorisation applicable.

## État de livraison

**Cette session :** audit et spécification documentés; aucun nouveau code Analytics/IA n'est revendiqué comme livré. Les PR existantes #292, #293 et #294 ont été fusionnées; cela ne résout pas la migration API 021, la configuration Stripe, ni la migration complète hors Supabase. La mise en œuvre Insights reste un chantier technique distinct, à faire sans dupliquer les écrans QMAPS déjà présents.

— Taktak
