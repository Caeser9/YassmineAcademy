# Yassmine Academy

Monorepo de la plateforme de cours d'anglais : API NestJS, interface Next.js, contrat Zod partagé et PostgreSQL.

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

L'interface est sur http://localhost:3000. L'API expose `/v1` au port défini par `PORT` (4000 par défaut). Les migrations créent les comptes, l'authentification (jetons de rafraîchissement, TOTP, journal d'audit), les leçons, les parents et les notifications.

## Sécurité du signup

- `@yassmine/shared` est la source du schéma d'entrée partagé par le navigateur et l'API : email normalisé, mot de passe et confirmation, date de naissance, fuseau horaire, langue et acceptation des conditions ; les propriétés inconnues sont rejetées.
- L'API limite le corps JSON à 8 KiB et les tentatives par IP (5 par minute par défaut).
- HIBP Passwords API est appelé avec le préfixe de cinq caractères SHA-1 uniquement ; une indisponibilité bloque l'inscription.
- Les mots de passe sont hachés avec Argon2id. Mémoire (64 MiB), itérations (3) et parallélisme (1) sont réglables via l'environnement.
- L'insertion de l'élève, de la date de naissance, de l'acceptation des conditions et du hash se fait dans une transaction. Seul le serveur fixe le rôle à `student` ; aucun `teacher_id` n'est accepté.
- Une adresse déjà enregistrée reçoit `409 EMAIL_ALREADY_REGISTERED` et le formulaire affiche l'erreur sous le champ email. Aucun second compte ni lien de vérification n'est créé.
- La date de naissance est stockée comme `DATE`. `terms_accepted_at` et `terms_version` conservent la preuve d'acceptation ; `email_verified_at` est renseigné après validation du lien.
- Les liens de vérification Gmail utilisent un jeton aléatoire de 256 bits, dont seul le SHA-256 est conservé. Ils expirent après 24 heures par défaut, ne servent qu'une fois et le jeton est transmis dans le fragment `#` de l'URL afin de ne pas être envoyé aux serveurs web dans la requête initiale.
- Configurer `GMAIL_SMTP_USER`, `GMAIL_SMTP_APP_PASSWORD` et `WEB_PUBLIC_URL` dans `.env.local`. Utiliser un mot de passe d'application Google, jamais le mot de passe du compte.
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
- L'enseignante écrit des **notes pour l'élève** (`shared_notes`, visibles sur ses pages) et des **notes privées** (`private_notes`, jamais renvoyées à un élève ou un parent).

## Tests de bout en bout

```powershell
pnpm --filter @yassmine/api test:e2e
```

Le script crée une base jetable `yassmine_e2e` sur le serveur de `DATABASE_URL`, applique toutes les migrations, lance l'API sur le port 4199 avec `EMAIL_TRANSPORT=outbox` (les e-mails sont écrits en JSON dans un dossier temporaire, rien n'est envoyé), vérifie réservation, annulation, leçons, devoirs, notes, parents et contrôles d'accès, puis supprime la base. La base de développement n'est jamais touchée.

`EMAIL_TRANSPORT=outbox` et `EMAIL_OUTBOX_DIR` fonctionnent aussi en développement pour travailler sans Gmail.

## Réservation d'une leçon d'essai

- Le calendrier par défaut utilise `Africa/Tunis`, du lundi au samedi, de 10:00 à 18:00, avec des créneaux de 60 minutes. Une réservation doit être faite au moins 24 heures avant et peut être annulée jusqu'à 12 heures avant le début.
- `GET /v1/booking/availability` ne retourne que les créneaux libres. `POST /v1/booking/trial` valide de nouveau le créneau côté serveur et une contrainte PostgreSQL empêche tout chevauchement, y compris en cas de requêtes simultanées.
- Une annulation met la réservation à l'état `cancelled`, ce qui rend aussitôt le créneau disponible. Le lien d'annulation utilise un jeton aléatoire de 256 bits, uniquement stocké sous forme de hash SHA-256, et transmis dans le fragment `#` de l'URL.
- La migration crée un profil calendrier professeur par défaut, sans identifiants de connexion inventés. Le compte enseignant réel devra être activé avec l'adresse e-mail du professeur et un parcours de définition de mot de passe sécurisé avant l'écran de gestion des disponibilités.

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
- Le moteur de réservation exclut les créneaux marqués indisponibles, et vérifie à nouveau cette règle avant toute création de réservation.
- `/teacher/dashboard/lessons` sépare les leçons à venir des leçons passées. Chaque détail de leçon permet au professeur d’ajouter un lien HTTPS de visioconférence ; après la fin de la leçon, il peut enregistrer la présence, les notes, des devoirs et du vocabulaire.
- L’élève consulte le détail depuis `/dashboard/lessons`, peut rejoindre le lien vidéo fourni, ou annuler dans le délai applicable. Les devoirs, le vocabulaire et les notes sont disponibles dans leurs pages dédiées ; l’élève peut marquer un devoir comme terminé et un mot comme révisé.
- Les routes contrôlent la session et le rôle. Un élève ne peut consulter ou modifier que ses propres données ; un professeur ne peut accéder qu’aux leçons qui lui appartiennent. Les liens de visioconférence sont limités à HTTPS.

## Visioconférence Google Meet et Notifications

- Depuis le détail d'une leçon (`/teacher/dashboard/lessons/[lessonId]`), l'enseignant peut lancer directement une réunion Google Meet via un bouton d'action dédié.
- Si aucun lien n'est renseigné, le système génère automatiquement une URL Google Meet unique au format standard (`https://meet.google.com/xxx-yyyy-zzz`). L'enseignant peut également saisir son propre lien ou le modifier.
- Le déclenchement de la réunion effectue trois opérations coordonnées :
  1. Ouvre la salle de visioconférence dans un nouvel onglet pour l'enseignant.
  2. Envoie un e-mail d'invitation avec un bouton d'accès direct et les détails du cours à l'adresse e-mail de l'élève.
  3. Enregistre une notification en base de données liée au compte de l'élève (`notifications`).
- Côté élève :
  - Un bandeau animé « COURS EN DIRECT » s'affiche sur le tableau de bord (`/dashboard`) pour rejoindre la salle de classe en un clic.
  - La barre de navigation affiche un badge avec le nombre de notifications non lues.
  - Une page dédiée `/dashboard/notifications` conserve l'historique complet des alertes et invitations, avec horodatage, statut de lecture et action pour marquer comme lu.

## Responsables (guardians) et élèves mineurs

- Un compte `guardian` (inscription via `/guardian/signup`) peut être lié à un ou plusieurs élèves. En dessous de `GUARDIAN_AGE_THRESHOLD` ans (12 par défaut), l'élève n'a pas de login : le responsable crée son profil et gère réservations, annulation, profil et test de niveau en son nom.
- Entre le seuil et 18 ans, le responsable lie un compte élève existant par email ; la liaison reste `pending` jusqu'à acceptation par l'élève depuis `/dashboard`. Le responsable n'a alors qu'une visibilité sur les leçons et notifications.
- À 18 ans, tout accès tuteur est révoqué automatiquement. Les notes privées de l'enseignante ne sont visibles ni par les élèves ni par les responsables ; les responsables ne voient pas non plus les notes visibles ni les devoirs.
- Voir `docs/adr/0001-guardians-and-minors.md` pour les données collectées sur les mineurs.

Les migrations de ce dépôt sont destinées à une base neuve ; elles ne remplacent pas une migration de production.
