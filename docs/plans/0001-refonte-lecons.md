# Plan — Refonte des leçons (`trial_bookings` → `lessons`)

Statut : **implémenté** (migration `013_lessons`, voir ADR 0002).

## Pourquoi

Toutes les leçons vivent dans `trial_bookings` : l'essai gratuit, mais aussi les devoirs, le vocabulaire, les notes, la présence et le lien vidéo s'y rattachent (migration `009`). Les sprints suivants ont besoin d'une vraie leçon :

| Sprint | Besoin |
|---|---|
| 2 — Programmes et prix | une leçon appartient à un programme (prix, durée) |
| 4 — Réservation | essai **ou** leçon payante, reports, états du cours |
| 6 — Notes | notes **visibles** par l'élève + notes **privées** de l'enseignante |
| 7 — Crédits | le grand livre débite/rembourse une leçon précise |

Plus on attend, plus il y aura de code à migrer (aujourd'hui : ~1 700 lignes dans 7 services, 6 pages web, 4 leçons en base de dev).

## Objectif et limites

- **But** : une table `lessons` saine, sans changement visible pour l'élève, le parent ou l'enseignante — à une exception près (notes visibles, voir plus bas).
- **Hors périmètre** : programmes, prix, crédits, reports côté interface. La refonte prépare leurs colonnes et contraintes, les sprints 2/4/7 les remplissent.

## Schéma cible

```
lessons
  id                  UUID PK                 -- mêmes id qu'aujourd'hui
  teacher_id          → teacher_profiles
  student_id          → users  (NULL autorisé seulement pour un essai pas encore rattaché à un compte)
  kind                'trial' | 'paid'
  status              'scheduled' | 'cancelled' | 'completed' | 'no_show'
  starts_at, ends_at  TIMESTAMPTZ (UTC)
  video_url           HTTPS uniquement
  shared_notes        TEXT  -- visibles par l'élève (et le parent si autorisé)
  private_notes       TEXT  -- enseignante uniquement, jamais renvoyées ailleurs
  cancelled_at, cancelled_by ('student'|'guardian'|'teacher'), late_cancellation BOOLEAN
  rescheduled_from_id → lessons   -- un report = annulation + nouvelle leçon liée
  completed_at
  created_at
  EXCLUDE (teacher_id, tstzrange) WHERE status = 'scheduled'   -- anti double réservation conservé
  CHECK (kind = 'trial' OR student_id IS NOT NULL)

trial_details                      -- ce qui n'a de sens que pour l'essai public
  lesson_id PK → lessons
  full_name, email, level, goal
  cancellation_token_hash          -- lien d'annulation sans compte
```

- `lesson_homework`, `lesson_vocabulary`, `notifications` gardent `lesson_id` : leurs clés étrangères suivent automatiquement le renommage.
- `attendance_status` disparaît : `completed` = présent, `no_show` = absent, `scheduled` après l'heure = à renseigner.
- Sprint 2 ajoutera `program_id` ; sprint 7 fera pointer le grand livre vers `lessons.id`.

## Migration `013_lessons` (sans perte)

On **renomme** au lieu de recopier : les `id` et toutes les clés étrangères sont conservés.

1. `ALTER TABLE trial_bookings RENAME TO lessons` ; type `booking_status` → `lesson_status`, valeur `confirmed` → `scheduled`, ajout de `completed` et `no_show`.
2. Ajout de `kind` (toutes les lignes existantes = `trial`), `cancelled_by`, `late_cancellation`, `rescheduled_from_id`, `completed_at`.
3. Création de `trial_details` remplie depuis `full_name, email, level, goal, cancellation_token_hash`, puis suppression de ces colonnes dans `lessons`.
4. `attendance_status` : `present` → `completed`, `absent` → `no_show`, puis suppression.
5. `lesson_notes` → `private_notes` (c'est leur usage actuel, cf. ADR 0001) ; ajout de `shared_notes` vide.
6. Recréation de la contrainte d'exclusion et des index sous leurs nouveaux noms.

## Code à adapter

| Zone | Fichiers | Changement |
|---|---|---|
| Contrat partagé | `packages/shared/src/index.ts` | `status` : `scheduled \| cancelled \| completed \| no_show` ; `kind` ; `sharedNotes` / `privateNotes` ; schéma de mise à jour enseignant |
| Réservation | `booking.service.ts`, `teacher-schedule.service.ts`, `auth.service.ts` (rattachement des essais à l'inscription) | écrire dans `lessons` + `trial_details` |
| Leçons | `lesson.service.ts` | présence → statut ; notes privées réservées à l'enseignante, notes visibles à l'élève |
| Tableaux de bord | `dashboard.service.ts`, `guardian.service.ts`, `notifications.service.ts` | requêtes sur `lessons` |
| Web | pages leçon élève, enseignante et parent | `confirmed` → `scheduled` ; deux champs de notes chez l'enseignante |
| Docs | README, ADR 0001 | nouveau modèle, règle des notes |

Pour éviter de répéter les jointures dans sept services, les requêtes de lecture d'une leçon seront regroupées dans un module `lesson.queries.ts`.

## Le seul changement visible : les notes

Ton plan prévoit des **notes visibles** et des **notes privées** ; l'ADR 0001 a rendu toutes les notes privées. La refonte suit ton plan : l'enseignante aura deux champs, « Notes for the student » et « Private notes ». Les notes existantes deviennent privées (aucune fuite).

**À trancher** : le parent d'un enfant de moins de 12 ans voit-il les notes visibles et les devoirs ? (Proposition : oui pour les moins de 12 ans, non pour les 12–17 ans sauf accord de l'élève — à décider avec le seuil d'âge.)

## Vérification

Il n'existe aucun test automatisé aujourd'hui. Avant de toucher au code :

1. Ajouter un script de test de bout en bout de l'API (comme celui utilisé pour l'authentification) : réservation d'essai, annulation par lien, rattachement à l'inscription, leçon côté élève/enseignante/parent, devoir, vocabulaire, notes.
2. Le lancer **avant** la refonte (référence) puis **après** : mêmes résultats attendus.
3. Tester la migration sur une copie de la base de dev (`pg_dump` → base temporaire) avant la vraie.
4. Contrôle visuel des pages leçon élève, enseignante et parent.

## Découpage proposé (un commit chacun)

1. Script de test API + exécution de référence.
2. Migration `013_lessons` + `lesson.queries.ts` + services API.
3. Contrat partagé + pages web.
4. Docs (README, ADR 0001 mis à jour, ADR 0002 « modèle des leçons »).

Estimation : une à deux sessions de travail.
