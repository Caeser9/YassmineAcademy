# ADR 0002 — Modèle des leçons

## Statut

Accepté — implémenté dans la migration `013_lessons` (plan : `docs/plans/0001-refonte-lecons.md`).

## Contexte

Toutes les leçons étaient stockées dans `trial_bookings`, alors que les sprints suivants (programmes et prix, reports, crédits) ont besoin d'une leçon générale, rattachée à un élève et à son état réel. Les notes de cours étaient en plus toutes privées, alors que le plan produit prévoit des notes visibles et des notes privées.

## Décisions

- **Une seule table `lessons`**, obtenue en renommant `trial_bookings` : les `id` et les clés étrangères (`lesson_homework`, `lesson_vocabulary`, `notifications`) sont conservés.
- **`kind`** : `trial` ou `paid`. Pas de valeur par défaut : chaque insertion doit dire ce qu'elle crée. Une leçon `paid` exige `student_id`.
- **`status`** : `scheduled`, `cancelled`, `completed`, `no_show`. La présence (`attendance_status`) est absorbée : `completed` = présent, `no_show` = absent ; une leçon `scheduled` dont l'heure est passée attend que l'enseignante la renseigne. Des contraintes lient `cancelled` ↔ `cancelled_at` et `completed`/`no_show` ↔ `completed_at`.
- **Annulation** : `cancelled_by` (`student`, `guardian`, `teacher`, `system`) et `late_cancellation` (annulée après le délai de `teacher_profiles.cancellation_notice_hours`). Seule l'enseignante peut annuler hors délai ; ces champs serviront à la politique de crédits.
- **Report** : annulation de la leçon d'origine + nouvelle leçon avec `rescheduled_from_id`. L'interface de report viendra avec le sprint 4.
- **Anti double réservation** : contrainte d'exclusion sur toute leçon non annulée (une leçon terminée occupe toujours son créneau).
- **`trial_details`** : nom, e-mail, niveau, objectif et jeton d'annulation de l'essai public. Le niveau et l'objectif d'une leçon viennent de là, sinon du test de niveau et du profil de l'élève (`lesson.queries.ts`).
- **E-mails de leçon** : envoyés au contact de l'essai (le parent pour un enfant), sinon à l'adresse du compte élève — jamais à l'adresse synthétique d'un enfant.
- **Notes** : `shared_notes` (visibles par l'élève) et `private_notes` (enseignante uniquement). Les notes existantes sont devenues privées. Les responsables ne voient ni l'un ni l'autre pour l'instant.

## Conséquences

- Sprint 2 ajoutera `program_id` à `lessons` ; sprint 7 fera pointer le grand livre de crédits vers `lessons.id`.
- L'API expose `status`, `kind`, `sharedNotes` et, pour l'enseignante uniquement, `privateNotes`. `attendanceStatus` et `lessonNotes` disparaissent du contrat.
- Les listes « passées » incluent désormais les leçons terminées et absentes, pas seulement les leçons confirmées.

## Décision ouverte

Ce que voit le responsable d'un enfant de moins de 12 ans (notes visibles, devoirs) — à trancher avec le seuil d'âge.
