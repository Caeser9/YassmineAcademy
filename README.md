# Yassmine Academy

Monorepo de la plateforme de cours d'anglais : API NestJS, interface Next.js, contrat Zod partagé et PostgreSQL.

## Mise en ligne

Le tutoriel complet, de Git au monitoring, est dans [docs/devops/tutoriel.md](docs/devops/tutoriel.md). Chaque `git push` sur `main` est pris par Jenkins (`jenkins/`, `Jenkinsfile`) : tests, images, essai complet, puis installation sur le serveur (`deploy/`), surveillé par Prometheus et Grafana (`deploy/monitoring/`).

## Démarrage local

Prérequis : Node.js 24.11 ou supérieur, pnpm 12 et Docker Compose.

```powershell
Copy-Item .env.example .env.local
Copy-Item apps/web/.env.example apps/web/.env.local
pnpm install
docker compose --env-file .env.local up -d postgres
pnpm db:migrate
pnpm dev
```

L'interface est sur http://localhost:3000. L'API expose `/v1` au port défini par `PORT` (4000 par défaut). Les migrations créent les comptes, l'authentification (jetons de rafraîchissement, TOTP, journal d'audit), les leçons et les notifications.

### Sans terminal, avec Docker

Double-cliquer sur `Lancer le site.cmd` : il démarre Docker Desktop si besoin, prépare la dernière version du site, la lance et ouvre http://localhost:3000. Ensuite, le groupe `yassmine-site` de Docker Desktop a les boutons démarrer et arrêter. Relancer le fichier après une modification du code.

Il remplace `pnpm dev` et utilise la même base, les mêmes fichiers et le même `.env.local` : ne pas lancer les deux ensemble. Les migrations sont appliquées au démarrage. Configuration : `local/compose.yml`.

### Repartir de zéro

`pnpm trial:reset` montre ce qui serait gardé (compte de l'enseignante, services, prix, disponibilités, moyens de paiement) ; `pnpm trial:reset --confirm` le fait. L'ancienne base et les fichiers sont mis de côté, pas supprimés.

## Sécurité du signup

- `@yassmine/shared` est la source du schéma d'entrée partagé par le navigateur et l'API : email normalisé, mot de passe et confirmation, date de naissance, fuseau horaire, langue et acceptation des conditions ; les propriétés inconnues sont rejetées.
- L'API limite le corps JSON à 8 KiB et les tentatives par IP (5 par minute par défaut).
- HIBP Passwords API est appelé avec le préfixe de cinq caractères SHA-1 uniquement ; une indisponibilité bloque l'inscription.
- Les mots de passe sont hachés avec Argon2id. Mémoire (64 MiB), itérations (3) et parallélisme (1) sont réglables via l'environnement.
- L'insertion de l'élève, de la date de naissance, de l'acceptation des conditions et du hash se fait dans une transaction. Seul le serveur fixe le rôle à `student` ; aucun `teacher_id` n'est accepté.
- Une adresse déjà enregistrée reçoit `409 EMAIL_ALREADY_REGISTERED` et le formulaire affiche l'erreur sous le champ email. Aucun second compte ni lien de vérification n'est créé.
- La date de naissance est stockée comme `DATE`. `terms_accepted_at` et `terms_version` conservent la preuve d'acceptation ; `email_verified_at` est renseigné après validation du lien.
- Les liens de vérification Gmail utilisent un jeton aléatoire de 256 bits, dont seul le SHA-256 est conservé. Ils expirent après 24 heures par défaut, ne servent qu'une fois et le jeton est transmis dans le fragment `#` de l'URL afin de ne pas être envoyé aux serveurs web dans la requête initiale.
- Configurer `GMAIL_SMTP_USER`, `GMAIL_SMTP_APP_PASSWORD` et `WEB_PUBLIC_URL` dans `.env.local`. Utiliser un mot de passe d'application Google, jamais le mot de passe du compte. Pour envoyer depuis une adresse du domaine, remplir `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER` et `SMTP_PASSWORD` : ils remplacent Gmail pour les e-mails du site, pas pour les alertes.
- La connexion émet deux cookies `HttpOnly`, `SameSite=Lax` : un jeton d'accès signé (HS256) valable 15 minutes (`ya_access`), et un jeton de rafraîchissement opaque de 256 bits (`ya_refresh`, restreint à `/api/v1/auth`, seul son SHA-256 est stocké). Chaque rafraîchissement remplace le jeton ; réutiliser un jeton déjà remplacé révoque toute la session (détection de vol). Une session dure au plus 7 jours (`SESSION_TTL_HOURS`), la rotation ne la prolonge pas. La déconnexion révoque la session. En production, les cookies sont `Secure` et exigent HTTPS.
- Côté navigateur, `apiFetch` (`apps/web/src/lib/api-fetch.ts`) rafraîchit automatiquement après un 401 ; les rafraîchissements simultanés sont sérialisés entre onglets (Web Locks).
- Le compte enseignant exige la vérification en deux étapes (TOTP, application d'authentification). Après la première connexion, l'enseignante est dirigée vers `/teacher/security` ; tant que le TOTP n'est pas activé, seules les routes d'activation lui sont accessibles. Le secret est chiffré en AES-256-GCM (`TOTP_ENCRYPTION_KEY`), un code ne peut servir qu'une fois, et dix codes de secours à usage unique sont fournis.
- `audit_log` journalise connexions, échecs, étapes TOTP, codes de secours, réutilisation de jeton et déconnexions. La table refuse toute modification ou suppression (trigger).
- Renseigner `AUTH_TOKEN_SECRET` et `TOTP_ENCRYPTION_KEY` (32 octets aléatoires en base64 chacun) dans `.env.local` ; l'API refuse de démarrer sans eux.
- En production, configurer un proxy de confiance, HTTPS, une base avec identifiants dédiés et les variables Argon2 après mesure sur l'infrastructure cible.

## Modèle des leçons

- Toutes les leçons vivent dans `lessons` (migration `013`, ADR 0002) : type `trial` ou `paid`, état `scheduled`, `cancelled`, `completed` ou `no_show`, qui a annulé (`cancelled_by`) et si c'était hors délai (`late_cancellation`), lien vers la leçon d'origine en cas de report.
- Les informations propres à l'essai public (nom, e-mail, niveau, objectif, jeton d'annulation) sont dans `trial_details`.
- Une contrainte PostgreSQL interdit deux leçons non annulées qui se chevauchent pour la même enseignante ; une leçon payante exige un élève.
- L'enseignante écrit des **notes pour l'élève** (`shared_notes`, visibles sur ses pages) et des **notes privées** (`private_notes`, jamais renvoyées à un élève).

## Tests de bout en bout

```powershell
pnpm --filter @yassmine/api test:e2e
```

Le script crée une base jetable `yassmine_e2e` sur le serveur de `DATABASE_URL`, applique toutes les migrations, lance l'API sur le port 4199 avec `EMAIL_TRANSPORT=outbox` (les e-mails sont écrits en JSON dans un dossier temporaire, rien n'est envoyé), vérifie réservation, annulation, leçons, devoirs, notes, crédits et contrôles d'accès, puis supprime la base. La base de développement n'est jamais touchée.

`EMAIL_TRANSPORT=outbox` et `EMAIL_OUTBOX_DIR` fonctionnent aussi en développement pour travailler sans Gmail.

## Parcours, classes et programmes de cours

- **Plus d'essai gratuit** : un nouvel élève crée son compte, puis choisit à l'onboarding son parcours — **soutien scolaire** (primaire, collège ou secondaire) ou **formation d'anglais** (petit groupe ou individuel). Les essais passés restent dans l'historique.
- **Classes** (`/teacher/dashboard/classes`) : l'enseignante crée une classe avec ses dates et ses horaires hebdomadaires ; une séance est générée pour chaque créneau. La durée proposée est de **1 h 30** pour le soutien scolaire et **1 h** pour les cours d'anglais (`sessionMinutes` dans `packages/shared`) ; l'enseignante peut la changer pour chaque créneau, de 30 minutes à 4 heures. La base impose les formats : soutien = groupe de 10 au maximum, formation = groupe de 4 au maximum ou individuel (1). Une classe de cours d'anglais enseigne **un service** ; une classe de soutien a un niveau scolaire. La plateforme ne propose que les élèves qui veulent ce service dans ce format (ou qui ont ce niveau) et n'ont pas encore de classe pour lui ; ils peuvent être choisis dès la création. Un élève peut être dans plusieurs classes, **une par service**. Ces règles sont aussi vérifiées par la base (`class_members_guard`). Une classe créée avant les services n'accepte pas de nouvel élève tant que son service n'est pas choisi dans ses réglages. Une erreur de service se corrige au même endroit, même avec des élèves : ils restent dans la classe et reçoivent le nouveau service dans leurs choix ; l'ancien n'est retiré que s'il venait de la classe (`student_services.added_by_class_id`). Les conflits avec une autre séance ou une indisponibilité sont refusés et listés.
- **Changer l'horaire** remplace les séances futures et garde les séances passées. **Archiver** une classe annule ses séances futures et en retire les élèves.
- **Programme de cours** : l'enseignante dépose dès le départ les cours (titre, texte, fichiers). Les élèves voient tous les titres sur `/dashboard/course` ; le cours n°N s'ouvre quand la N-ième séance non annulée de la classe est terminée. Le calcul se fait à la lecture, sans tâche planifiée.
- **Fichiers privés** : PDF, images, Word, PowerPoint, Excel, MP3/M4A ou texte, 20 Mo maximum. Le type est vérifié par l'extension *et* le contenu du fichier. Ils sont stockés hors du dossier public (`COURSE_FILES_DIR`, par défaut `apps/api/private-files/course-files`, ignoré par git) et servis par `/v1/course/files/:id` uniquement à l'enseignante et aux membres, une fois le cours ouvert.
- Les séances de classe ne sont annulables que par l'enseignante. Devoirs et vocabulaire d'une séance sont copiés pour chaque élève présent. L'invitation Google Meet part vers chaque élève.

## Services et prix

L'enseignante gère ses services de cours d'anglais et les prix du soutien scolaire sur `/teacher/dashboard/services`. Un prix vaut pour **une séance et un élève**. Les services ont un prix par format (groupe, individuel) ; le soutien a un prix par niveau scolaire, baccalauréat compris. Un service s'archive, il ne se supprime pas.

Les montants sont stockés en millimes entiers (1 DT = 1000). La table `session_prices` ne se modifie jamais : chaque changement ajoute une ligne, et la plus récente est le prix actuel. **Choix de l'élève** : à l'onboarding, un élève en cours d'anglais choisit son format, puis un ou plusieurs services proposés dans ce format (`student_services`). Le choix se modifie ensuite depuis le profil, mais on ne change pas de parcours tant qu'on est dans une classe. Un élève inscrit avant les services passe par `/onboarding/course` à sa prochaine connexion.

Le détail est décrite dans [`docs/plans/0003-services-et-paiements.md`](docs/plans/0003-services-et-paiements.md).

## Groupes ouverts, demandes et disponibilités

- **Niveau et ouverture** : une classe d'anglais a un niveau (ou « tous niveaux »), et un groupe peut être « ouvert aux demandes ». Les classes individuelles ne le sont jamais.
- **Choisir un groupe** : sur `/dashboard/groups`, l'élève voit les groupes ouverts de ses services ou de son niveau scolaire : niveau, horaires, rythme, prix et places. Jamais les autres élèves ni le lien de réunion.
- **Demande** : l'enseignante l'accepte ou la refuse depuis l'accueil ou la page Classes. Un refus est définitif pour ce groupe. Rejoindre une classe annule les autres demandes pour le même service ; fermer, archiver ou changer le service d'un groupe annule ses demandes et prévient les élèves.
- **Messages** : l'élève reçoit une notification et un e-mail avec les détails quand il entre dans une classe, quelle que soit la manière. L'enseignante reçoit une notification et un e-mail pour la première demande d'un élève dans un groupe, et une notification quand un élève choisit un service ou le soutien et attend une classe. Elles sont sur `/teacher/dashboard/notifications`, avec un lien vers la fiche de l'élève ; le compteur du menu se met à jour chaque minute.
- **Disponibilités** : l'élève indique ses heures libres, à l'heure de l'académie. L'enseignante les voit dans les demandes, les fiches élèves et au moment de créer une classe. Son accueil liste aussi les élèves qui attendent une classe, avec un lien vers leur fiche.

## Crédits et absences

- **Un crédit = une séance** d'un service dans un format, ou de soutien à un niveau scolaire. Un crédit d'un service ne paie pas un autre service. Le solde devient négatif seulement si l'enseignante autorise une séance sans crédit : elle reste à régler.
- **Retrait automatique** : une tâche (chaque minute, `CREDITS_TICK_MS`) retire un crédit à chaque élève de la classe quand une séance se termine, même si l'enseignante n'a pas noté la présence. Les séances d'avant la migration `025` ne comptent pas. Une classe sans service attend d'en avoir un.
- **Absence** : l'élève l'annonce depuis ses séances. Annoncée au moins 12 h avant (`cancellation_notice_hours`), la séance n'est pas comptée ; plus tard, elle l'est. L'enseignante est prévenue.
- **Sans crédit, pas d'accès** : à 0 crédit, l'élève ne reçoit plus le lien de la séance (ni page, ni liste, ni notification, ni e-mail), il voit un lien pour payer. L'enseignante peut l'autoriser pour **une** séance depuis la page de la séance (`join_allowed`) : elle est alors comptée et reste à régler. Une séance qu'il n'a pas pu rejoindre n'est pas comptée (`locked_out`, décidé une fois à la fin). Avec un lien fixe, un élève qui l'a gardé peut encore l'ouvrir : l'enseignante le refuse dans Google Meet.
- **Corrections** : sur la page de la séance, l'enseignante note la présence et peut compter ou non la séance pour chaque élève. Annuler une séance rend les crédits ; corriger le service d'une classe déplace les crédits déjà utilisés.
- **Ajout** : l'enseignante ajoute les séances payées depuis la fiche de l'élève (`/teacher/dashboard/credits` donne la vue d'ensemble). L'élève est prévenu de l'ajout, puis quand il lui reste 1 ou 0 séance et à la première séance due.
- **Registre** : `credit_entries` ne se modifie jamais ; une erreur se corrige par une nouvelle ligne.

## Paiements

- **À la main** : l'argent ne passe jamais par la plateforme, elle garde seulement la trace. L'enseignante active les moyens (espèces, mandat, virement, D17, Flouci) et écrit ses coordonnées sur `/teacher/dashboard/payments` ; les élèves connectés les voient sur `/dashboard/payments`.
- **Déclaration** : l'élève choisit le service, un nombre libre de séances, le moyen et la date. Le montant est calculé par le serveur au prix actuel. Cinq déclarations sans réponse au maximum.
- **Justificatif** (facultatif) : la famille joint une capture ou une photo (JPEG, PNG, WebP ou PDF, 5 Mo), à la déclaration ou plus tard, et peut la remplacer tant que l'enseignante n'a pas répondu. Le type est vérifié sur le contenu. Les fichiers sont privés (`PAYMENT_PROOFS_DIR`, par défaut `apps/api/private-files/payment-proofs`) : seuls l'élève et l'enseignante y accèdent, par l'API.
- **Réponse** : l'enseignante confirme (en corrigeant si besoin le nombre de séances et le montant) ou refuse avec un motif. La confirmation ajoute les séances, numérote le reçu et prévient la famille, en une seule transaction. Un paiement reçu directement s'enregistre depuis la fiche de l'élève.
- **Annulation** d'un paiement confirmé : les séances sont retirées et le reçu est marqué « annulé ».
- **Reçu PDF** (`payments/receipt.ts`, pdfkit et police DejaVu pour l'arabe) : généré à la demande. Ce n'est **pas une facture**.

## Dashboard élève

- `/dashboard` est réservé aux élèves authentifiés. L'API n'expose que le profil et les réservations appartenant à la session en cours.
- Le dashboard affiche les leçons à venir et passées, le récapitulatif des crédits, des devoirs, du vocabulaire et des notes. Les sections dont le module métier n'existe pas encore affichent volontairement un état vide plutôt que des données fictives.
- Le profil permet de mettre à jour le nom affiché, le fuseau horaire, la langue et l'objectif d'apprentissage via le contrat Zod partagé. L'adresse e-mail reste non modifiable dans cette étape.

## Onboarding et test de niveau

- Après une première connexion, un élève est dirigé vers `/onboarding/profile`, puis `/onboarding/level-test` avant d'accéder au dashboard. Les accès directs au dashboard appliquent la même vérification côté API.
- Le profil initial enregistre prénom, nom, objectif, langue, fuseau horaire et, facultativement, une photo de profil. Les photos sont limitées à JPEG, PNG ou WebP (2 MiB), vérifiées côté serveur et ne sont jamais acceptées sous forme d'URL arbitraire.
- Le test initial comporte dix questions. Le score et le niveau indicatif sont calculés côté serveur, avec les priorités de l'élève et ses besoins complémentaires. Seul un compte avec le rôle `teacher` peut consulter la liste des élèves via `/v1/teacher/students`.

## Activation et dashboard professeur

- Le profil calendrier professeur par défaut est volontairement créé sans accès de connexion. Pour l'activer, renseigner dans `.env.local` `TEACHER_EMAIL`, `TEACHER_INITIAL_PASSWORD` (12 à 128 caractères), `TEACHER_FIRST_NAME`, `TEACHER_LAST_NAME` et, si nécessaire, `TEACHER_TIME_ZONE`.
- Vérifier d'abord la configuration Gmail (`GMAIL_SMTP_USER`, `GMAIL_SMTP_APP_PASSWORD`, `WEB_PUBLIC_URL`), puis lancer `pnpm teacher:activate`. Cette commande privée crée le compte avec le rôle `teacher`, utilise Argon2id et la vérification HIBP par k-anonymat, lie le compte au calendrier par défaut et envoie l'e-mail de vérification.
- La commande refuse de promouvoir un compte existant ou de remplacer un professeur déjà vérifié. Si l'envoi a échoué avant la vérification, la relancer avec le même e-mail renouvelle uniquement le lien de vérification.
- Une fois connecté, le professeur accède à `/teacher/dashboard`. Il ne voit que les élèves ayant réservé avec lui, leur test de niveau, leurs objectifs, leurs priorités et leurs leçons à venir ou passées. Les routes API associées nécessitent une session avec le rôle `teacher`.

## Disponibilités et gestion des leçons

- Le professeur configure son fuseau horaire et ses créneaux hebdomadaires dans `/teacher/dashboard/availability`. Il peut aussi déclarer des indisponibilités ponctuelles. Une indisponibilité qui chevauche une leçon confirmée est refusée ; modifier les règles ne déplace ni ne supprime jamais une réservation existante.
- La génération des séances de classe saute les créneaux déclarés indisponibles et les signale comme conflits.
- `/teacher/dashboard/lessons` sépare les leçons à venir des leçons passées. Chaque détail de leçon permet au professeur d’ajouter un lien HTTPS de visioconférence ; après la fin de la leçon, il peut enregistrer la présence, les notes, des devoirs et du vocabulaire.
- L’élève consulte le détail depuis `/dashboard/lessons`, peut rejoindre le lien vidéo fourni ; seules ses anciennes leçons individuelles peuvent être annulées dans le délai applicable. Les devoirs, le vocabulaire et les notes sont disponibles dans leurs pages dédiées ; l’élève peut marquer un devoir comme terminé et un mot comme révisé.
- Les routes contrôlent la session et le rôle. Un élève ne peut consulter ou modifier que ses propres données ; un professeur ne peut accéder qu’aux leçons qui lui appartiennent. Les liens de visioconférence sont limités à HTTPS.

## Listes : recherche, filtres et pagination

Chaque liste de la plateforme a une recherche, des filtres et une pagination, avec les mêmes composants (`apps/web/src/app/components/list-controls.tsx`).

- **Filtrées par l'API** (listes sans limite) : séances de l'enseignante (`GET /v1/teacher/lessons/search`, aussi pour la fiche d'un élève avec `studentId`), séances de l'élève (`GET /v1/dashboard/student/lessons`), élèves de l'enseignante (`GET /v1/teacher/students/search`), notifications (`GET /v1/notifications` et celles d'un enfant, paginées dès qu'un paramètre est donné). Paramètres communs : `q`, `page`, `pageSize` (5 à 50) ; séances : `relation` (`upcoming`/`past`), `type`, `classId`, `status`, `from`/`to` ; élèves : `track`, `schoolStage`, `assessment`, `membership`. Les schémas sont dans le contrat partagé ; un paramètre inconnu répond 400. La recherche est littérale (`%` et `_` ne sont pas des jokers).
- **Filtrées dans le navigateur** (listes courtes, chargées en entier) : classes, séances et programme d'une classe, candidats à ajouter, indisponibilités, devoirs, vocabulaire, notes, programme de l'élève. La recherche ignore majuscules et accents.
- Non paginées volontairement : les membres d'une classe (10 au plus), les devoirs et le vocabulaire d'une seule séance, les demandes de responsable.

## Accès aux séances (bouton « Join lesson ») et notifications

- **Google Meet automatique** (recommandé) : l'enseignante connecte une fois son compte Google (page *Classes* → « Connect Google account »). Ensuite, 5 minutes avant chaque séance, l'API crée un événement privé dans son Google Agenda avec une réunion Google Meet (API Google Calendar, `conferenceData`), enregistre le lien sur la séance, et le bouton des élèves devient cliquable. Une tâche interne passe toutes les 30 s (`GOOGLE_MEET_TICK_MS`) ; le lien est aussi créé à la demande si quelqu'un ouvre la séance à ce moment-là. La séance est verrouillée pendant la création : une seule réunion par séance. Le jeton Google est chiffré (AES-256-GCM) et révoqué à la déconnexion.
- **Mode de création** (carte Google de la page *Classes*, `PUT /v1/teacher/google/mode`, migration `017`) : `automatic` (par défaut, 5 minutes avant) ou `manual` : rien n'est créé tant que l'enseignante n'a pas cliqué sur « Start lesson » ; la tâche interne et l'ouverture de la séance ne créent rien, et les élèves voient « Waiting for your teacher… » (`waitsForTeacher` dans la séance et le tableau de bord) puis le bouton devient vert dès le démarrage.
- **Nom d'une classe** : l'enseignante le change dans l'onglet *Settings* (`PUT /v1/teacher/classes/:id/name`, 2 à 120 caractères). Les séances, les membres et le plan de cours ne changent pas ; les élèves voient le nouveau nom.
- **Lien fixe** (alternative) : une réunion réutilisable collée dans l'onglet *Settings* d'une classe remplace la création automatique pour cette classe ; une séance individuelle peut aussi avoir son propre lien. Seuls les liens `https://` sont acceptés. L'application ne fabrique plus de faux codes Meet (migration `015`).
- **Bouton « Join lesson »** (élève) et **« Start lesson »** (enseignante) : actif de **5 minutes avant le début** jusqu'à la fin de la séance ; avant, il est grisé avec l'heure d'ouverture et un compte à rebours. Il apparaît sur la page de la séance, sur l'aperçu élève le jour de la séance.
- **Appliqué par l'API** : le lien n'est envoyé aux élèves qu'à partir de 5 minutes avant le début (`lessonJoinWindow` dans le contrat partagé) ; avant, `videoUrl` vaut `null` et `joinOpensAt` indique l'heure d'ouverture. La page se recharge seule au moment où la fenêtre s'ouvre. `start-meet` est refusé avant cette fenêtre ou sans lien.
- **Une seule notification par séance** (migration `018`, `lessons.students_notified_at`) : le premier « Start lesson » prévient les élèves (notification + e-mail) ; les clics suivants, même simultanés, rouvrent seulement la réunion (`notified: false`). L'enseignante peut renvoyer volontairement avec « Resend notification » (`POST /v1/lessons/:id/resend-notification`), au plus une fois toutes les 2 minutes. Si l'envoi échoue, le prochain clic réessaie.
- **Rappels** (migration `032`, `lesson_reminders`) : 24 h puis 1 h avant chaque séance, l'élève reçoit une notification et un e-mail. Une tâche passe chaque minute (`REMINDERS_TICK_MS`) ; chaque rappel est enregistré avant l'envoi et ne part donc jamais deux fois. Après un arrêt du serveur, le premier part encore jusqu'à 2 h avant la séance, le second jusqu'à l'ouverture du bouton. Rien pour une séance annulée ni pour un élève qui a annoncé son absence. Un élève sans crédit est invité à payer. Le rappel ne contient jamais le lien de la réunion. Un e-mail qui échoue n'est pas renvoyé, la notification reste.
- **Devoirs** (migration `033`) : l'élève confirme qu'un devoir est fait (avec une question avant), et l'API dit s'il l'a été à temps, jusqu'à la fin du jour de la date limite à l'heure de l'académie. L'enseignante reçoit une notification à la première confirmation et voit l'état de chaque élève sur la page de la séance. La veille de la date limite, à partir de 17 h, l'élève qui n'a pas confirmé reçoit un seul rappel (notification et e-mail, un message pour tous ses devoirs) ; après un arrêt du serveur, il part encore jusqu'à 20 h le jour même. Rien pour un devoir sans date ni pour un élève qui a quitté la classe.
- **« Start lesson »** ouvre la réunion pour l'enseignante et prévient chaque élève : notification sur son tableau de bord et e-mail.
- La page `/dashboard/notifications` conserve l'historique des alertes, avec statut de lecture.

### Configurer Google (une fois)

1. Sur [console.cloud.google.com](https://console.cloud.google.com), créer un projet, puis activer **Google Calendar API**.
2. *Google Auth Platform* (écran de consentement) : type **External**, nom de l'application, e-mail de contact ; ajouter le scope `https://www.googleapis.com/auth/calendar.events`.
3. Passer l'application en **In production** (sans demander de vérification : l'enseignante verra un avertissement « application non validée » à accepter une fois). En mode *Testing*, Google fait expirer l'accès au bout de 7 jours.
4. *Clients* → **Create client** → *Web application* ; URI de redirection autorisé : `http://localhost:3000/api/v1/teacher/google/callback` en local (et l'adresse HTTPS du site en production).
5. Copier l'identifiant et le secret dans `.env.local` (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`), redémarrer l'API, puis connecter le compte depuis la page *Classes*.

À vérifier avec le vrai compte : la création de Meet via l'API Calendar avec un compte Gmail personnel, et le fait qu'un élève non invité doit « demander à participer » (l'enseignante l'admet) — c'est le fonctionnement normal de Google Meet pour les comptes personnels.

## Langues du site

Le site est en **français** à la première visite ; le bouton **FR / EN** de chaque en-tête change la langue, gardée dans le cookie `lang`. Dans le code, le texte anglais est la clé : `t('Sign in')` donne « Se connecter » grâce au dictionnaire `apps/web/src/lib/fr.ts`. Pour corriger une traduction, on change seulement la partie droite de ce fichier.

- `lib/i18n.tsx` : `t()` pour un texte, `lazyText()` pour les listes écrites hors d'un composant, `dateLocale()` pour les dates. `{count|séance|séances}` choisit le singulier ou le pluriel.
- Les messages de l'API restent en anglais dans l'API et sont traduits à leur arrivée par `lib/api-fetch.ts` (`apiFetch`, `publicFetch`) ; ceux qui contiennent un nombre ou un nom ont un motif dans `frPatterns`.
- `pnpm --filter @yassmine/web check:translations` liste les textes sans traduction. Un oubli ne casse rien : le texte s'affiche en anglais.
- Jamais traduits : cours, devoirs, vocabulaire, noms et thèmes des services, questions du test de niveau. Les textes légaux, les notifications et les e-mails sont en français, sauf l'e-mail de vérification, écrit dans la langue choisie à l'inscription.
- Pour ajouter une langue : un dictionnaire comme `fr.ts`, son entrée dans `i18n.tsx`, son code dans `lang.ts` et dans `supportedLocales` (`packages/shared`), son bouton dans `language-switch.tsx`.

## Premiers pas, visite guidée et aide

- Inscription, connexion et profil : de petites aides sous les champs (`.field-hint`). La barre des étapes est `components/onboarding-progress.tsx`.
- Visite de l'espace élève : `dashboard/components/student-tour.tsx`, 7 étapes, chacune attachée à un lien du menu (`href`). Si ce lien change, changer aussi l'étape. Elle s'ouvre seule une fois ; `users.tour_seen_at` (migration `034`) la retient dans le compte. « Revoir la visite » est dans le menu et sur la page Aide.
- Questions courantes : `dashboard/help/page.tsx`. À mettre à jour si une règle change (délai d'absence, crédits, paiements).

## Page d'accueil et textes légaux

- `/` présente les cours ; les services viennent de `GET /v1/public/offer` (public, sans compte) et suivent donc ceux de l'enseignante. Les **prix n'y sont jamais** : ils ne se voient qu'avec un compte.
- `/terms` et `/privacy` sont en français. Les informations de l'académie (responsable, adresse, contact, hébergeur, INPDP, remboursement, conservation) se remplissent dans **`apps/web/src/lib/site.ts`** ; ce qui manque y est marqué « à compléter ». `legalDraft` affiche « Version de travail » jusqu'à la relecture par un professionnel. Si la plateforme garde ou envoie une nouvelle information, mettre à jour `/privacy`.
- Loi organique tunisienne n° 2004-63 : déclaration préalable à l'INPDP (art. 7), accord du tuteur **et** autorisation du juge de la famille pour un enfant (art. 28), autorisation pour un transfert à l'étranger (art. 51 et 52). À vérifier avec un professionnel avant l'ouverture. L'accord du parent est demandé à l'inscription d'un mineur (`users.parent_consent_at`, migration `031`).

## Plusieurs comptes pour l'espace enseignante

- `teacher_profiles.user_id` est le compte principal : son nom est montré aux familles et il reçoit les e-mails. Les autres comptes sont dans `teacher_members` (migration `035`), avec les mêmes droits.
- Dans le code, chercher l'espace d'un compte avec la vue `teacher_access` (compte principal compris), jamais avec `teacher_profiles.user_id`.
- `TEACHER_ACTION=create|replace|add|remove` choisit ce que fait `activate-teacher.ts` ; sur le serveur, `deploy/create-teacher.sh` (`--add`, `--remove`, `--replace`). Retirer un accès garde la ligne du compte : les paiements et les crédits gardent leur auteur.

## Google et partage du lien

- `app/sitemap.ts` et `app/robots.ts` : l'accueil et l'inscription sont proposés à Google. Les pages privées portent `X-Robots-Tag: noindex` (`next.config.ts`). Une nouvelle page privée hors de ces dossiers est à y ajouter.
- `/terms` et `/privacy` restent hors de Google tant que `legalDraft` vaut `true` dans `lib/site.ts`, puis y entrent toutes seules.
- L'adresse officielle est `url` dans `lib/site.ts`. L'image montrée quand on partage le lien est `app/opengraph-image.png` (1200 x 630).

## Mot de passe oublié

- `/forgot-password` envoie un lien par e-mail ; `/reset-password` permet de choisir un nouveau mot de passe (12 caractères minimum, refusé s'il figure dans une fuite connue).
- Le lien fonctionne **une seule fois, pendant 1 heure**, et seul le dernier envoyé est valable. Trois e-mails par heure et par compte au maximum. La réponse ne dit jamais si le compte existe. Seule l'empreinte du jeton est gardée (`password_reset_tokens`, migration `030`).
- Après le changement, tous les appareils sont déconnectés et un e-mail prévient la personne. L'enseignante garde sa double authentification.

## Élèves mineurs

- Il n'y a **pas de compte parent** : le parent crée le compte élève de son enfant avec sa propre adresse e-mail et l'utilise directement. Deux enfants ont deux comptes, avec deux adresses différentes.
- À l'inscription, si l'élève a moins de 18 ans, le **nom et le téléphone d'un parent** sont obligatoires. L'enseignante les voit sur la fiche de l'élève ; ils se modifient dans le profil.
- Voir `docs/adr/0004-no-guardian-accounts.md`.

Les migrations de ce dépôt sont destinées à une base neuve ; elles ne remplacent pas une migration de production.
