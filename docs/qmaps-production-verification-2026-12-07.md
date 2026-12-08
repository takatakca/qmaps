# QMAPS — vérification de production du 7 décembre 2026

Signé **Taktak @ ChatGPT**. Suivi : [issue #17](https://github.com/takatakca/qmaps/issues/17) et [journal Drive](https://docs.google.com/document/d/13oYdHkyD5SGCQ_M0JkZ1xBV6ZNQFxZhSZR5vADbC1r0).

**L’API publique annonce maintenant `8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396`. Les 404 historiques de lecture d’abonnement ne sont plus observés. Le projet reste non accepté à 100 %.**

Les observations de cette page sont datées. Elles ne prouvent aucune nouvelle livraison ultérieure, lecture propriétaire positive, recette fournisseur Stripe ou publication en boutique.

## Reçus publics actuels

Lectures anonymes effectuées le 7 décembre entre **18:56 et 19:01 UTC (13:56–14:01 HNE)** par Firecrawl avec `maxAge: 0`. Les réponses et identifiants de collecte sont conservés dans [le reçu JSON](evidence/qmaps-production-public-2026-12-07.json).

| Contrôle | Résultat directement obtenu |
| --- | --- |
| Manifeste API direct | HTTP 200, composant API QMAPS, SHA `8e6ffa9…` |
| Manifestes API des trois proxys | HTTP 200, même SHA; relecture des quatre origines à 19:01 UTC, SHA inchangé |
| Manifestes web de qmaps.ca, www.qmaps.ca et qmaps.takatak.ca | Trois HTTP 200, même SHA `8e6ffa9…` |
| Santé directe et trois proxys | Quatre HTTP 200, JSON QMAPS/PostgreSQL/version 1 |
| Claim, profil, console des revendications, historique personnel et abonnement | **20 GET**, tous HTTP 401 JSON exact `{"error":"Connexion requise"}`, sur API directe et trois proxys |
| Identité et préférences anonymes sur les trois proxys | Six HTTP 401 avec le même refus QMAPS |
| Catalogue historique, limite 1 | Trois HTTP 200; une fiche et un curseur par réponse |
| Catalogue paginé Montréal | Sept points d’entrée, chacun avec deux HTTP 200 : **12 + 12 fiches**, toutes à Montréal, sans doublon et avec progression du curseur |
| Routes Stripe Node | Cinq GET refusés en **405**, JSON `Méthode non autorisée` : Checkout/portail directs et canoniques, webhook direct |

Les routes privées ont été sondées avec un UUID synthétique, sans créer de fiche. Le contrôle s’arrête au refus invité : il ne démontre ni existence de cette fiche, ni attribution, ni lecture propriétaire.

Ce transport expose le statut, le type de contenu et le JSON, mais pas les en-têtes `Cache-Control` et `Allow`. **Le gate CLI complet de 48 assertions n’a pas été exécuté et n’est pas présenté comme réussi.** Les GET Stripe ne sont ni des Checkout, ni des appels de portail, ni des webhooks signés.

## Registre SQL et accès opérateur

Aucun déploiement ou SQL n’a été exécuté par cette reprise. La demande de connexion Coolify a été interrompue sans session opérateur confirmée. L’environnement local est devenu indisponible : erreur exec-server HTTP 502, puis refus « Selected environment … is unavailable ».

Le registre physique `qmaps_private.schema_migrations(filename, applied_at)`, les sauvegardes, leur restauration et la chronologie de la nouvelle image ne sont pas inspectés. Le dernier recensement de 20 migrations reste historique. **Ne pas réappliquer 021 ou 022 à l’aveugle.**

Dans le [code de la révision annoncée](https://github.com/takatakca/qmaps/blob/8e6ffa9052b4c2fbf1c9b24ef99f852c596e1396/server/index.mjs), la santé exige les fonctions et droits de 021/022. Le HTTP 200 est cohérent avec ces dépendances présentes; cette inférence ne remplace ni le registre ni une comparaison de leur définition.

La prochaine intervention opérateur suit le [guide de reprise](qmaps-reprise-live-2026-12-05.md) : retrouver la ressource Compose existante `qmaps-api-postgresql`, lire le registre et les fonctions, faire un dump sans purge et une restauration de contrôle, comparer les recensements et registres, puis appliquer seulement les migrations absentes. Le workflow SSH frontend ne livre pas cette API.

## Travail de facturation récupéré

Avant l’indisponibilité de l’environnement, le lot local `185f828d70846a4f54c66a722d185dc635c5e0cd` avait terminé 326 tests ciblés, typecheck et build. Il n’avait pas été poussé.

Les patches complets conservés ont été réappliqués mécaniquement au parent `8e6ffa9…`, puis les quatorze fichiers ont été sauvegardés et relus dans GitHub : [commit de récupération a0fdd710](https://github.com/takatakca/qmaps/commit/a0fdd71058afe3ea9c31dcc009af52fc8901ff47), exactement **14 fichiers, 642 ajouts et 26 suppressions**. Le nouvel objet Git porte un autre SHA; l’ancien objet local inaccessible n’a pas été comparé directement.

Le lot ajoute le consommateur de facturation à `/compte`, des retours Node propres au compte QMAPS, le contrôle de session avant/après réponse, l’abandon des réponses tardives et le versionnement des réservations Checkout. La revue du cœur et du routeur conserve les paramètres Classic, les gardes de propriété et les reçus existants.

**Ces résultats locaux et la reconstruction ne sont pas des preuves LIVE du nouveau parcours.** Le [commit complémentaire 00b5aa5e](https://github.com/takatakca/qmaps/commit/00b5aa5e4aebbdf62fe19a7afcdc1ad02ab0f31d) traite la livraison séparée du web et de l’API : la lecture privée doit confirmer le contrat serveur avant de monter les commandes, le POST porte ce contrat pour qu’une ancienne API le refuse avant tout appel fournisseur, et sa réponse est revérifiée avant navigation. L’état d’abonnement d’une ancienne API reste lisible. Ce complément n’a pas été exécuté localement après l’indisponibilité; les résultats CI du candidat exact et son éventuel déploiement sont suivis dans la PR et l’issue #17.

À **19:00:43 UTC**, le connecteur Stripe répond toujours `UNAUTHORIZED` : « This app connection requires reauthentication. Reconnect the app and try again. » La demande sécurisée de reconnexion a déjà été présentée. Aucun compte Sandbox, hôte isolé, base, prix ou destination webhook réels n’est identifié. Aucun appel fournisseur n’a été exécuté.

## Natifs : artefacts, signature et boutiques

Le dernier [run natif 47655387613](https://github.com/takatakca/qmaps/actions/runs/47655387613), source `f0ccc866…`, reste en échec global. Les entrées natives et son workflow sont inchangés entre cette source et `8e6ffa9…`.

- Android : compilation, vérificateurs et émulateur réussis; la signature refuse de produire un résultat de distribution faute de clé autorisée.
- iOS : compilation et installation simulateur réussies, build iPhone non signé; aucun export IPA signé attesté.
- Quatre artefacts non expirés sont disponibles jusqu’au **6 mars 2027** : APK debug, AAB non signé, archive iOS non signée et captures.
- Les anciennes préversions GitHub et la preuve historique Play interne ne sont pas une publication actuelle Play/Amazon/Apple.

Les étapes de signature avec les éléments du titulaire, de vérification sur appareil et de soumission restent ouvertes. Aucun nouveau certificat, clé ou achat n’a été créé.

## Food Hub : rapprochement de la même passe

Le [reçu signé Food Hub #105](https://github.com/takatakca/foodhubca/issues/105#issuecomment-7492948065) et son [index Drive](https://docs.google.com/document/d/1RQg2SeZAww8c9P4_4ZDI6qkiYHCItDIrTeSlkWRpg3s) ont été écrits puis relus.

Un [complément de preuves](evidence/foodhub-production-supplement-2026-12-07.json) conserve la lecture SQL du **7 décembre à 19:11:22 UTC** : `fh_apply_skip_notice(text,text,jsonb,text,jsonb)` est présente, SECURITY INVOKER, `search_path=pg_catalog`, exécutable par `service_role` et non par `anon`/`authenticated`; MD5 du corps `fbf5a8ff7c4fbc543148f8461959d23d`. Le reçu PostgREST service_role 200/anonyme 401 du 6 décembre reste historique et n’a pas été rejoué.

Le 7 décembre à 18:53–18:56 UTC, Food Hub sert `d8029393d552469619b7f08502518dfb06886abd`, santé **7/7**. Une lecture SQL READ ONLY retrouve le signal exact du GET de santé contemporain et rattache les comptages à la base active : **0 écran**, une tablette NDG_MAIN sans battement authentifié exploitable; aucune livraison conservée ni installation LOY4LTY/REW4RD. La rétention des événements empêche de conclure à l’absence de tout historique.

Les maps OAuth stockées comptent zéro Pending, ce qui ne couvre pas les identifiants historiques en variables d’environnement. Le routage Saint-Léonard attend encore le nom Clover exact. Aucune chaîne réelle commande fournisseur → Food Hub → Clover → billet cuisine n’est prouvée par cette passe.

À **19:05:44 UTC**, [la page tablette](https://foodhub.on2go.ca/tablette) répond HTTP 200 et affiche le lien de la release existante `tablet-v1.0.0`. La lecture GitHub confirme son asset APK de **1 655 408 octets**, digest publié `8802c568e20e4e3b6edaaa7a86856d6db50cbf011a01ef0550d502fd9e1f87dc`. Il n’a pas été republié ni installé pendant cette reprise. Le relais `ecrans.on2go.ca` n’a fourni aucun contenu au lecteur indépendant (erreur de résolution DNS); cette erreur n’est pas un statut HTTP du service.

## Relève et critères encore ouverts

1. Auditer le registre réel et la sauvegarde/restauration de l’API, puis terminer le gate HTTP complet et les lectures propriétaire/administrateur positives avec les comptes et attributions autorisés existants.
2. Vérifier le nouveau parcours indépendant après livraison coordonnée du serveur et du web. Ne pas traiter un retour de Checkout comme une preuve de paiement.
3. Identifier et configurer la préproduction Stripe isolée autorisée; obtenir Checkout réel, événement signé par Stripe, reçu durable, état d’abonnement, rejeu et portail selon le protocole. Aucun Sandbox sur la production Classic.
4. Terminer les fonctions Classic restantes, les correspondances d’identités et la parité de données/objets avant retrait du SDK et des services Supabase. La [matrice de relève Classic](qmaps-classic-zero-supabase-gap-2026-12-07.md) détaille le code encore à réaliser, les neuf sections de fiche, les médias et la conservation de la provenance; ces travaux ne sont pas tous bloqués par une connexion propriétaire.
5. Terminer signatures, installation et distributions natives; obtenir les preuves marchandes, cuisine, écrans et points Food Hub.

Les notes des 5 et 6 décembre restent historiques. Aucun compte, rôle, objet métier, paiement, commande ou impression n’a été créé pour satisfaire artificiellement un contrôle. **Aucune clôture à 100 %, aucun courriel `TERMINÉ — QMAPS` tant que l’ensemble des critères n’est pas vérifié.**

— Taktak @ ChatGPT
