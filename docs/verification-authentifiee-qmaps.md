# Recette authentifiée QMAPS

Le contrôle public `node scripts/verify-live-routing.mjs` ne connecte aucun compte. Les contrôles de rôle ci-dessous vérifient les lectures de comptes autorisés sans écrire de données de recette en production. Le mode `--existing-sessions` réutilise les sessions autorisées déjà actives. Les écritures de vérification sont exercées séparément sur une pile jetable.

Les refus anonymes de session, de préférences et de revendication doivent renvoyer seulement le message JSON QMAPS « Connexion requise » avec `401` et `Cache-Control: no-store`. Une réponse qui autorise le cache public ou comporte d’autres champs échoue au contrôle.

Le mode `public` du workflow de production vérifie également que l’API directe et les trois sites refusent l’accès anonyme au statut d’abonnement avec le JSON QMAPS attendu et les directives de cache `private, no-store`. Pour rejouer ce contrôle sans ouvrir de session, utiliser une fiche publique existante et la révision effectivement déployée.

```sh
node scripts/verify-live-routing.mjs --api-sha "$EXPECTED_API_SHA" --claim-routes "$PUBLIC_LISTING_ID" --directory-pages --subscription-route "$PUBLIC_LISTING_ID"
```

Un `404` sur cette route signale que la disponibilité attendue reste à confirmer. Le reçu privé du propriétaire se vérifie séparément.

Pour une révision qui livre le reçu exact de revendication, le mode `claim-receipt` du workflow vérifie aussi `GET /places/{fiche}/claim/receipt` sur l’API directe et ses alias navigateur. Le refus doit être un `401` JSON QMAPS avec `Cache-Control: private, no-store`. Utiliser le SHA de la révision et un UUID de fiche publique existante. Le contrôle s’exécute sans session ni écriture. La relecture du contenu du reçu reste un contrôle connecté séparé.

Pour une révision qui livre le reçu de retrait, le mode `claim-withdrawal` vérifie `GET /places/{fiche}/claim/withdrawals/{demande}` sur l’API directe et ses alias navigateur. Il exige le SHA exact de l’API et un UUID de fiche publique. Le contrôle utilise un UUID de demande fictif et attend un `401` JSON avec `Cache-Control: private, no-store`. La relecture du reçu par le demandeur se vérifie avec sa session autorisée.

Après livraison de l’API de gestion, le mode `ownership-console` contrôle les refus anonymes des reçus de revendication, de transfert et de signalement de fiche, de l’historique des décisions et des files paginées de transferts et de photos signalées. Il exige le SHA API complet et le refus `401` JSON privé sur l’API directe et les trois alias navigateur. Le vérificateur envoie un UUID fictif pour les reçus et les paramètres de compte requis. Les lectures connectées se vérifient avec les sessions déjà autorisées.

```sh
node scripts/verify-live-routing.mjs --api-sha "$EXPECTED_API_SHA" --ownership-console
```

## Avis marchands après livraison de l’API

Avec une fiche publique existante, vérifier la même version d’API avant et après les lectures sur les trois domaines et l’API directe.

```sh
node scripts/verify-live-routing.mjs --api-sha "$EXPECTED_API_SHA" --owner-reviews "$PUBLIC_LISTING_ID"
```

Le contrôle anonyme de `GET /places/{fiche}/owner-reviews` attend un refus JSON `401` avec `private, no-store`. Un `404` échoue. Ce contrôle n’ouvre aucune session. Il ne prouve ni le droit de réponse ni la présence des anciens avis.

Pour vérifier la lecture sans publier, ouvrir `/merchant?tab=reviews` dans une session de recette marchande déjà autorisée. Vérifier la redirection vers `/merchant/reviews`, sélectionner le commerce prévu et comparer les avis au jeu de référence. Si la capacité de pagination manque, la liste publique reste limitée à 100 avis en lecture seule. Avec la capacité confirmée, vérifier les boutons de réponse et, sur une fiche ayant plus de 100 avis visibles, passer au 101e et revenir à la première page. Ne soumettre aucune réponse. Consigner séparément la portée du contrôle et les versions du Web et de l’API, sans données de compte.

La recette Chromium utilise des données synthétiques. La suite PostgreSQL isolée vérifie la réponse au 101e avis et son masquage entre deux lectures. Une réponse tardive doit être refusée, le 102e avis doit rester accessible et la réponse précédente doit être intacte après rétablissement.

## Vérifier un rôle en production, en lecture seule

Le workflow manuel `qmaps-production-readonly.yml` exécute les contrôles anonymes `public`, `claim-receipt`, `claim-withdrawal`, `owner-editor`, `owner-reviews` et `ownership-console`. Pour les lectures connectées, exécuter `scripts/verify-authenticated-routing.mjs` avec Node 22 ou plus récent et le mode `--existing-sessions`. Le vérificateur réutilise les sessions déjà autorisées et envoie uniquement des requêtes GET.

| Mode | Variables à fournir par le coffre | Preuve attendue |
| --- | --- | --- |
| Client | `QMAPS_QA_CLIENT_HANDLE`, `QMAPS_QA_CLIENT_SESSIONS`, `QMAPS_QA_OBSERVER_HANDLE`, `QMAPS_QA_OBSERVER_SESSIONS` | Deux identités distinctes, leurs préférences et favoris lisibles, le refus `409` si le contexte de lecture désigne l’autre compte de recette et le refus de la console. Aucune fiche de test nécessaire. |
| Revendication retirée | `QMAPS_QA_CLIENT_HANDLE`, `QMAPS_QA_CLIENT_SESSIONS`, `QMAPS_QA_PLACE_ID`, `QMAPS_QA_WITHDRAWN_CLAIM_ID` | Le demandeur relit le reçu privé de sa revendication déjà retirée sur `qmaps.ca` et `www.qmaps.ca`. Les deux réponses portent `private, no-store` et la route refuse un contexte de compte différent. |
| Commerçant | `QMAPS_QA_MERCHANT_HANDLE`, `QMAPS_QA_MERCHANT_SESSIONS`, `QMAPS_QA_PLACE_ID` | Fiche désignée détenue par le commerçant, profil exact lisible avec son compte, contexte de compte différent et console refusés. La fiche n’a pas besoin d’être publique. |
| Revendication approuvée | Mêmes variables que pour le commerçant. Choisir une fiche ayant déjà une revendication approuvée pour ce compte sur l’API indépendante. | Chaque domaine couvert renvoie la décision enregistrée dans le suivi du demandeur, le droit de gestion actuel et le profil exact de la fiche. La lecture de la revendication vérifie également le refus JSON exact du contexte d’un autre compte. |
| Reçu de dépôt approuvé | Variables du mode Commerçant et `QMAPS_QA_CLAIM_REQUEST_ID` fourni par le coffre. | Le demandeur relit le reçu privé et le suivi de son dépôt approuvé et confirme la gestion actuelle ainsi que les neuf sections de la même fiche sur les deux domaines. |
| Admin | `QMAPS_QA_ADMIN_HANDLE`, `QMAPS_QA_ADMIN_SESSIONS` | Les trois compteurs de la console QMAPS, les revendications, les décisions récentes et la file paginée des transferts sont lisibles pour ce compte. La console annonce aussi la création de transferts et le refus motivé disponibles. Chaque lecture refuse un contexte de compte différent. Une file vide est valide. Aucune décision ni modification de fiche ou de rôle. |
| Reçu administrateur | Variables du mode Admin et `QMAPS_QA_APPROVED_CLAIM_ID` fourni par le coffre. | Le reçu privé identifie exactement la demande déjà approuvée par cet administrateur et confirme que son attribution est toujours valide. La file est lue après le reçu. Elle doit exclure cette demande précise, même si une autre demande porte sur la même fiche. Lorsqu’une version de révision figure dans la file, son format doit être valide. La lecture du reçu vérifie aussi le refus du contexte de compte différent. |
| Modération | Variables du mode Admin et `QMAPS_QA_LISTING_REPORT_ID` fourni par le coffre. | La première page de photos signalées et le reçu exact d’un signalement déjà traité par cet administrateur sont lisibles avec des réponses privées et sans mise en cache. Les deux routes refusent le contexte de compte différent. |

```sh
node scripts/verify-authenticated-routing.mjs --live-qa --client-only --existing-sessions
node scripts/verify-authenticated-routing.mjs --live-qa --claim-withdrawal-only --existing-sessions
node scripts/verify-authenticated-routing.mjs --live-qa --merchant-only --existing-sessions
node scripts/verify-authenticated-routing.mjs --live-qa --approved-claim-only --existing-sessions
node scripts/verify-authenticated-routing.mjs --live-qa --claim-receipt-only --existing-sessions
node scripts/verify-authenticated-routing.mjs --live-qa --admin-only --existing-sessions
node scripts/verify-authenticated-routing.mjs --live-qa --admin-approval-only --existing-sessions
node scripts/verify-authenticated-routing.mjs --live-qa --admin-moderation-only --existing-sessions
```

Chaque variable `QMAPS_QA_<RÔLE>_SESSIONS` contient un objet JSON qui associe à `https://qmaps.ca` et `https://www.qmaps.ca` le cookie complet `__Host-qmaps_session` déjà autorisé pour l’origine en question. Ajouter `https://qmaps.takatak.ca` pour chaque rôle si ses sessions y sont également autorisées. Le vérificateur contacte uniquement les origines fournies. Les cookies doivent être distincts pour chaque rôle et chaque domaine. Les identifiants `HANDLE` et les identifiants de fiche ou de revendication restent requis selon le rôle. Avant les lectures métier d’un domaine, le vérificateur confirme avec `GET /me` que chaque rôle correspond au même UUID de compte que sur le domaine principal. Une session manquante, expirée ou associée à un autre compte fait échouer le parcours.

Les modes `--admin-only`, `--admin-approval-only` et la recette complète vérifient que la console annonce l’historique disponible. Sur chaque origine, `GET /api/v1/browser/console/claim-decisions` doit répondre en JSON avec `private, no-store` dans les trois cas. Sans session, le statut attendu est 401. Avec le compte administrateur attendu, le statut est 200. Si le contexte de compte diffère, le statut est 409.

Ces trois modes relisent `GET /api/v1/browser/console` avec le même compte avant la consultation des files et après les contrôles de contexte. À chaque lecture, les indicateurs de création de transferts (`owner_transfer_create_available`) et de refus motivé (`claim_rejection_reason_available`) doivent valoir le booléen JSON `true`. Une valeur absente, fausse ou de type inattendu interrompt le diagnostic sur le domaine concerné, même si les files restent lisibles. Ce contrôle confirme les capacités annoncées. Seule la recette isolée vérifie les écritures correspondantes. Le mode de modération reste indépendant.

L’historique contient au plus 25 décisions distinctes, des plus récentes aux plus anciennes, sans coordonnées ni notes. Une fiche masquée a un identifiant et un nom nuls. La file relue ensuite doit exclure ces décisions. En mode reçu administrateur, l’approbation doit apparaître dans l’historique sauf si les 25 places sont occupées par d’autres décisions. Le reçu individuel reste obligatoire, même pour une approbation plus ancienne.

La file `GET /api/v1/browser/console/claims` et le reçu `GET /api/v1/browser/console/claims/{id}` se lisent indépendamment. Si la fonction PostgreSQL d’une de ces lectures manque ou perd son droit d’exécution, seule cette lecture renvoie 503 à l’administrateur. Conserver la session et relire le même dossier après rétablissement, sans renvoyer la décision. Les refus 401 sans session, 403 sans rôle administrateur et 409 avec un autre contexte de compte gardent la priorité.

En recette isolée, faire déposer une demande dans un autre onglet puis tenter de retirer une demande déjà traitée et de confirmer une décision périmée. Vérifier les refus HTTP 409 avec un message non vide et, respectivement, les codes `claim_submission_conflict`, `claim_withdrawal_conflict` et `claim_decision_conflict`. La console relit la file après un refus de décision et exige une nouvelle confirmation. Les anciennes réponses à un seul champ restent reconnues par leur libellé exact. Simuler aussi une réponse 409 contradictoire après une écriture réussie. Un code d’une autre opération, un champ supplémentaire ou un conflit générique impose la relecture du reçu exact sans répéter l’envoi. Vérifier séparément le changement de session.

En recette isolée, interrompre successivement la table des revendications, la référence de dépôt et le motif facultatif. Les deux routes de santé doivent répondre 503 pendant chaque interruption. Quand la table manque, les historiques et les reçus sont temporairement indisponibles. Une référence de dépôt indisponible laisse lisibles la file, le statut simple et le reçu de retrait par identifiant de revendication seul. Une demande liée à une référence précise ne doit jamais se rabattre sur la dernière demande de la fiche.

Vérifier aussi une restauration partielle de la fiche de demande. L’absence d’un champ de contact bloque le dépôt, la file et les décisions. Si la date de revue ou l’identité de la personne ayant statué manque, la file reste lisible, mais les reçus administratifs sont suspendus. Si seule la note interne manque, suspendre l’approbation et le retrait. Le reçu exact du demandeur reste lisible dans ces cas. Sans date de création ou identifiant interne de la demande, il reste consultable par référence de dépôt sans les détails qui exigent un classement chronologique.

En recette uniquement, suspendre le déclencheur de validation ou rendre le champ `updated_at` indisponible. Les deux routes de santé doivent répondre 503. Les lectures restent disponibles, sans bouton de retrait. Aucun dépôt, retrait ou décision ne doit commencer. Vérifier les codes `claim_submission_not_attempted`, `claim_withdrawal_not_attempted` et `claim_decision_not_attempted`, puis rétablir le schéma. Comparer les dossiers et le titulaire avant toute nouvelle confirmation explicite.

Si seul le champ du motif manque, le reçu reste lisible sans motif. Le refus motivé est suspendu et ne doit déclencher aucun refus simple. Après rétablissement, relire le motif initial et vérifier que la nouvelle demande reste en attente et que le titulaire n’a pas changé.

En recette isolée, interrompre l’approbation, le refus simple ou le refus motivé avant l’appel d’écriture. Seul un 503 JSON avec le code `claim_decision_not_attempted` confirme que l’API n’a pas lancé la décision. La console relit la file, efface l’accord et le motif, puis exige de vérifier la nouvelle version avant toute confirmation explicite. Une réponse perdue ou un 503 générique peut suivre une décision déjà enregistrée. Dans ce cas, relire le reçu exact sans renvoyer la décision. En production, les vérifications restent limitées aux lectures autorisées.

Ces mêmes modes contrôlent aussi `GET /api/v1/browser/console/owner-transfers/page` après vérification de la disponibilité des transferts et de la pagination dans la console. Le contrôle est limité à la première page de 100 demandes au plus et, si un curseur est fourni, à la suivante. Il vérifie les versions examinées, les parties distinctes, l’ordre chronologique, l’absence de doublons et les réponses JSON `private, no-store`. Une seconde page peut s’être vidée entre les lectures. Le vérificateur ne publie ni curseur ni motif de transfert.

Sur les deux routes de liste, une fonction de lecture ou de version indisponible entraîne un 404 pour l’administrateur. Un compte sans le rôle requis reçoit toujours 403. Un contexte de compte différent reçoit 409. Le reçu individuel reste indépendant de la file. En mode approbation, la dernière lecture vérifie toujours le reçu de revendication après les contrôles des transferts.

Depuis la migration 063, la liste classique appelle la fonction paginée. Si cette fonction manque, les deux listes répondent 404. Si seul le droit de l’appeler directement est indisponible, la liste classique reste lisible.

En recette isolée, interrompre séparément les tables des demandes, des décisions et des créations de transfert. Les deux routes de santé doivent signaler 503. Une interruption de la file laisse lisibles les reçus de création et les décisions déjà archivées. La lecture d’une décision encore en attente nécessite la file et renvoie alors 503. Si seule la table des créations manque, la file et les décisions restent lisibles. Après rétablissement, vérifier les références initiales et le titulaire avant toute nouvelle confirmation.

Répéter en recette en suspendant un seul champ à la fois. Sans le motif de la demande, les deux listes répondent 404 mais le reçu en attente reste lisible. Sans la date de revue, les listes restent lisibles mais la décision est suspendue. Sans la note de la décision archivée, son reçu répond 503 et les listes continuent d’exclure les demandes résolues grâce à la clé de décision.

Suspendre ensuite le déclencheur de validation des transferts. La création et la décision doivent répondre 503 avant toute écriture. Vérifier que le titulaire et les dates restent inchangés, puis rétablir le déclencheur, relire le dossier et confirmer de nouveau. L’approbation doit produire un seul reçu, actualiser la date de modification et donner accès à la gestion au nouveau titulaire.

En recette isolée, créer une demande concurrente puis modifier le dossier entre la lecture et la confirmation. Le premier conflit de création renvoie 409 avec le code `transfer_creation_conflict`. Un conflit à l’approbation ou au refus renvoie 409 avec `transfer_decision_conflict`. Le corps contient uniquement `code` et un message `error` non vide. La console relit la page courante et exige une nouvelle confirmation. Après un conflit de création, vérifier que la demande concurrente figure dans la file si elle appartient à cette page et que les champs restent remplis. La console ne doit pas attribuer cette création à la personne qui a reçu le conflit. Avec l’ancienne API, seul le message historique exact dans un objet limité au champ `error` identifie le conflit. Si le code correspond à une autre opération ou si le corps contient des champs supplémentaires, vérifier le reçu sans nouvel envoi.

En recette isolée, interrompre la décision de transfert entre la lecture et le clic. Seul un 503 avec le code `transfer_decision_not_attempted` et un message d’erreur, sans autre champ, garantit que l’API n’a pas lancé la décision. La console relit la même page, efface la note et demande un nouvel accord. Si le résultat reste incertain, elle consulte le reçu exact. Un 503 à la lecture de ce reçu laisse la décision en attente de vérification et permet de relire le reçu sans renvoyer le transfert.

Pour le dépôt d’un transfert, le 503 JSON avec les seuls champs `code` égal à `transfer_creation_not_attempted` et `error` non vide indique que l’écriture n’a pas démarré. Le brouillon reste modifiable et un nouvel accord est requis. Si la réponse est incertaine, conserver la référence et relire `GET /api/v1/browser/console/owner-transfers/requests/{requestId}` avec le compte d’origine, sans renvoyer le dépôt.

En recette isolée, interrompre cette lecture puis passer par « Mon espace » avant de revenir dans la console. Même si la création est indisponible, le bouton de relecture doit rester accessible. Vérifier après rétablissement que le reçu correspond à l’unique demande et que le propriétaire reste inchangé jusqu’à une décision distincte.

Pour la preuve côté commerçant, utiliser `--approved-claim-only`. Pour le reçu de l’administrateur qui a pris la décision, utiliser `--admin-approval-only`. Comparer la révision de l’API servie avec `node scripts/verify-live-routing.mjs --api-sha "$EXPECTED_API_SHA"` avant et après les lectures connectées. Une fiche attribuée directement ne suffit pas. Si aucun couple compte/fiche autorisé ne possède déjà cet historique, consigner le contrôle comme bloqué. Un transfert peut laisser une demande approuvée sans que le demandeur gère encore la fiche. Sur chaque domaine, le contrôle commerçant termine par la lecture du droit de gestion courant. Le contrôle administrateur relit le même reçu avant la file puis en dernier, après les refus de contexte. Il exige l’approbation par cet administrateur et l’attribution confirmée aux deux lectures. Chaque résultat décrit l’état observé au dernier GET sur ce domaine. Le parcours de soumission et de décision se rejoue sur la pile jetable.

Les modes `--approved-claim-only` et `--claim-receipt-only` exigent que `GET /me` annonce le suivi disponible. Ils vérifient `GET /me/claims` sans session (401) et avec un autre contexte de compte (409). Ils lisent les pages du compte autorisé jusqu’à celle de la fiche attendue. Chaque page contient au plus 20 fiches, triées strictement par identifiant. Le curseur éventuel correspond à la dernière fiche d’une page pleine. Le suivi doit montrer cette fiche avec son nom, le statut approuvé et le droit de gestion. Toutes les réponses du suivi exigent `private, no-store`. Les journaux omettent les noms, les références et les curseurs.

Si la fonction de suivi devient indisponible entre deux pages, l’API répond 503 et le compte conserve sa session. Le bouton « Réessayer » permet de reprendre avec le même curseur après rétablissement. La lecture du reçu exact reste indépendante. Pour un ancien retrait, une nouvelle demande peut avoir remplacé la ligne du suivi. Le mode `--claim-withdrawal-only` conserve donc la vérification par reçu.

En recette isolée, suspendre l’écriture avant le premier envoi d’une revendication. Seul le 503 JSON avec les deux champs `code` égal à `claim_submission_not_attempted` et `error` non vide confirme que **cet appel** n’a pas lancé le dépôt. Le formulaire conserve les champs modifiables, sans recherche de reçu ni nouvel envoi automatique. Rétablir le service et confirmer manuellement. Vérifier qu’un seul dépôt apparaît dans la file.

Si la même réponse survient lors de la reprise d’un envoi incertain avec la même référence, le premier dépôt peut déjà être enregistré. Conserver sa référence et vérifier son reçu. Un code différent, un message vide ou des champs supplémentaires ne permettent pas de conclure que le dépôt a été bloqué avant écriture.

En recette isolée, si la réponse du dépôt se perd, conserver la référence et les champs d’origine. Un statut global, même « refusé », peut concerner une autre demande. Si le reçu ou la reprise du dépôt répond 503, rétablir le service puis choisir « Actualiser le statut » pour relire le reçu exact sans nouvelle écriture. Vérifier séparément que « Reprendre l’envoi précédent » réutilise la même référence et ne crée aucun doublon. Les opérations sans référence ne doivent jamais servir de repli automatique. En production, se limiter aux lectures avec les comptes autorisés.

Pour relier une approbation à son dépôt, exécuter `--claim-receipt-only` avec les sessions existantes du commerçant. La référence attendue est le `requestId` UUID v4 du dépôt initial. L’identifiant de la décision administrateur est distinct. Le vérificateur contrôle successivement le refus anonyme 401, la fiche et ses neuf sections, le reçu exact approuvé, le suivi du demandeur, les refus de contexte et enfin le droit de gestion actuel. Les trois réponses de la route du reçu exigent `private, no-store`. Ce mode se limite à qmaps.ca et www.qmaps.ca et ne publie aucun identifiant. Encadrer ces lectures avec le même contrôle de révision. Si la référence manque, ne pas renvoyer la demande. Le contrôle anonyme `claim-receipt` du workflow reste indépendant.

Le mode `--claim-withdrawal-only` s’utilise après livraison de la route privée et le contrôle de SHA avant et après. Fournir les sessions client existantes du même demandeur pour `qmaps.ca` et `www.qmaps.ca`, ainsi que les UUID de la fiche et de sa demande déjà retirée. Ce mode se limite à ces deux domaines. Sur chacun, la route de retrait doit renvoyer 401 JSON sans session, 200 pour le demandeur et 409 si le compte change. Les trois réponses doivent porter `private, no-store`. Le vérificateur consigne le résultat par domaine. En l’absence du reçu ou des sessions déjà autorisées, consigner le contrôle comme bloqué.

En recette isolée, interrompre la fonction de retrait après affichage du bouton. Un 503 avec les seuls champs `code` égal à `claim_withdrawal_not_attempted` et `error` non vide confirme que la requête d’écriture n’a pas démarré. Rétablir le service, puis utiliser « Vérifier le retrait ». Seul le reçu en attente du même compte, de la même fiche et de la même demande permet alors de proposer un nouveau retrait à confirmer. Si la demande a été traitée entre-temps, vérifier la décision sans renvoyer le retrait.

Simuler séparément la perte de la réponse après écriture. Un 503 générique, un reçu absent ou une lecture encore en attente ne permettent pas de répéter l’envoi. Relire le reçu exact et vérifier en base qu’un seul retrait a été enregistré. Répéter sur une fiche masquée sans afficher ses renseignements privés.

Pour relire également le dépôt initial après un nouveau dépôt, fournir dans le coffre la variable facultative `QMAPS_QA_WITHDRAWN_REQUEST_ID` avec la référence UUID v4 du dépôt retiré. La route `/claim/receipt` doit confirmer cette référence, le statut `rejected` et le motif `withdrawn`, avec les mêmes contrôles 401, 200 et 409. Une référence vide ou invalide interrompt la vérification avant toute requête. Les identifiants de dépôt et de retrait sont distincts.

Avec cette variable, le vérificateur ajoute `requestId` au GET privé de `/claim/withdrawals/{claimId}`. La réponse doit reprendre les deux références pour la même demande, la même fiche et le même compte. Deux dépôts retirés successivement ne sont pas interchangeables. Une paire qui ne correspond pas renvoie 404. Le contrôle échoue également si une API antérieure ignore le paramètre. Sans cette variable, seul le reçu de retrait est vérifié. Aucun de ces contrôles ne rejoue le dépôt ou le retrait.

Le mode `--admin-moderation-only` s’utilise après livraison de la route paginée des photos et du reçu privé de modération. Employer le même contrôle de SHA avant et après. Le reçu doit déjà appartenir au compte administrateur autorisé. Une page de photos vide est valable. Le vérificateur ne consigne ni les identifiants ni le contenu des réponses.

Le mode `owner-editor` vérifie les neuf sections de gestion de la fiche (profil, contact, adresse, catégories, horaires, heures spéciales, histoire, commodités et attributs). Le workflow utilise l’UUID public fourni et exige un refus JSON `401` non mis en cache pour chaque route sur les trois domaines web et sur l’API directe. Il encadre les contrôles par la comparaison du SHA exact de l’API. Un `404` ou une réponse HTML ne compte pas comme un refus valable. La commande équivalente est `node scripts/verify-live-routing.mjs --api-sha "$QMAPS_APPROVED_API_SHA" --owner-editor-routes "$QMAPS_PUBLIC_LISTING_ID"`.

Sur une pile jetable, interrompre séparément la lecture du profil et chacune des trois fonctions de modification. Un GET temporairement indisponible répond 503 et permet de réessayer sans perdre la saisie. Après un PUT refusé avant écriture, le 503 avec le code `profile_update_not_attempted` conserve le brouillon sans renvoi automatique. Une nouvelle confirmation reste soumise à la version et aux droits du propriétaire. Vérifier aussi une réponse perdue après écriture suivie d’une interruption de lecture. Le bouton « Réessayer » doit relire la fiche et confirmer les valeurs enregistrées sans second PUT.

Pour relire les neuf sections avec le compte marchand de recette déjà autorisé, exécuter `node scripts/verify-authenticated-routing.mjs --live-qa --owner-editor-only --existing-sessions` avec la session existante et la fiche rattachée au compte (`QMAPS_QA_PLACE_ID`). Vérifier de nouveau le SHA servi après la lecture et préserver la confidentialité des valeurs lues et de l’identifiant de la fiche. Un refus anonyme seul ne démontre ni cette lecture connectée ni la persistance d’une modification. Les écritures restent réservées à la CI isolée.

Le mode client accepte les listes vides et vérifie le format des préférences et favoris retournés. Une préférence doit contenir exactement `id`, `city`, `dismissed` et `category_ids`. Une fiche retirée doit avoir une ville nulle et une liste de catégories vide. Le contrôle laisse les données du compte intactes.

Après livraison séparée de l’API indépendante et de sa migration, `GET /v1/places/{fiche}/billing/subscription` et son alias navigateur `/api/v1/browser/places/{fiche}/billing/subscription` répondront pour le propriétaire actuel. La réponse contient la fiche, le plan, le statut et la période du seul abonnement lié à ce compte. Une fiche sans abonnement retourne `subscription: null`. Un abonnement rattaché à un ancien propriétaire retourne `409` « Facturation à vérifier pour cette fiche », sans exposer ses données. La publication du web ne livre pas cette route. Ce contrat de lecture ne compare ni ne migre les abonnements Classic et ne prouve ni un paiement ni la livraison d’un événement Stripe.

Un refus de console est confirmé uniquement par le `403` JSON de QMAPS. Une page `403` intermédiaire ne prouve pas que l’application refuse ce rôle.

Le mode doit être explicite. `--live-qa` sans mode n’ouvre aucune session. Utiliser seulement les comptes de recette identifiés `qa-…` et autorisés. Ne jamais mettre mots de passe, jetons, cookies ou corps de réponse dans le suivi. Consigner les domaines, le SHA de l’API et le résultat. Une lecture réussie n’est pas une preuve d’écriture, d’inscription, de revendication, de modération ou de paiement.

Avant de tester les revendications, utiliser le [contrôle anonyme des routes](launch-evidence.md#contrôle-reproductible-des-routes-de-revendication), qui distingue un refus invité `401` d’une route absente `404`.

## Vérifier les parcours avec écritures sur une pile jetable

La CI PostgreSQL exécute [la recette isolée](../server/test/authenticated-routing-live.mjs). Elle crée quatre comptes éphémères et une fiche sur sa pile locale isolée de la production. Elle ouvre des sessions pour les trois domaines, confirme la possession et les accès, enregistre une consultation puis le retrait d’une recommandation, et vérifie la persistance et l’isolation entre deux comptes. Elle confirme les révocations et rejoue le mode client en lecture seule sans mutation.

Ces résultats prouvent le comportement du code et du schéma, pas une opération métier en production. Vérifier à part la facturation dans [Stripe Sandbox](preproduction-verification-stripe-sandbox.md).
