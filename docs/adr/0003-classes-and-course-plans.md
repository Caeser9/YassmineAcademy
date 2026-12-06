# ADR 0003 — Parcours, classes et programmes de cours

## Statut

Accepté — implémenté dans la migration `014_classes_and_courses` (plan : `docs/plans/0002-classes-et-programmes.md`).

## Contexte

L'académie abandonne le cours d'essai gratuit. Les élèves suivent deux parcours : le soutien scolaire (toujours en groupe de 10 au maximum) et la formation d'anglais (groupe de 4 au maximum ou individuel). L'enseignante fixe tous les horaires et dépose un programme de cours dont le contenu s'ouvre séance après séance.

## Décisions

- **Parcours sur le compte élève** : `users.track` (`support` | `training`) avec `school_stage` pour le soutien ou `preferred_format` pour la formation (contrainte `users_track_details`). Un élève sans parcours est renvoyé à l'étape de profil de l'onboarding.
- **Une classe pour tout**, y compris l'individuel (une classe de capacité 1). Les formats autorisés sont une contrainte de la base (`classes_shape`).
- **Appartenance** : `class_members` avec `joined_at` / `left_at`. Un trigger verrouille la classe et refuse un ajout si elle est pleine, archivée, ou si le parcours de l'élève ne correspond pas ; un index unique limite chaque élève à une classe active.
- **Séances** : des leçons `paid` avec `class_id` et sans `student_id`, générées depuis l'horaire hebdomadaire (`class_schedule_slots`) dans le fuseau de l'enseignante. Toute la génération se fait dans une transaction : au moindre conflit (autre leçon, indisponibilité), rien n'est créé et les dates en conflit sont renvoyées.
- **Public d'une séance** : un élève y a accès s'il était membre de la classe au moment de la séance (`lessonAudienceIncludes`). L'historique reste donc juste quand un élève rejoint ou quitte une classe.
- **Programme** : `course_units` ordonnés par `position` (unicité différable pour réordonner) et `course_unit_files`. Le cours n°N est ouvert quand la N-ième séance non annulée de la classe est terminée. Le calcul se fait à chaque lecture, sans tâche planifiée ni état à synchroniser.
- **Fichiers** : stockés hors du dossier statique public, avec un nom aléatoire ; type déterminé par l'extension et les premiers octets, jamais par le type envoyé par le navigateur ; téléchargement en `attachment` uniquement pour l'enseignante propriétaire et les membres actifs, une fois le cours ouvert.
- **Annulation** : seule l'enseignante annule une séance de classe, puisqu'elle concerne tout le groupe.

## Conséquences

- Les routes `/v1/booking/*`, la réservation par un parent et les e-mails d'essai sont supprimés ; `trial_details` ne sert plus qu'à l'historique.
- Les règles de disponibilité hebdomadaire de l'enseignante ne servaient qu'aux essais ; seules les indisponibilités ponctuelles influencent encore la génération des séances.
- Devoirs et vocabulaire d'une séance de classe sont copiés pour chaque élève présent, afin que chacun suive sa propre progression.
- Sprint 2 (prix) et sprint 7 (crédits) se rattacheront à la classe ou à la séance.

## Décisions ouvertes

- Ce que les parents voient du programme de cours (aujourd'hui : rien), comme pour les notes et les devoirs.
- Présence par élève dans une séance de groupe (le statut `completed` / `no_show` vaut aujourd'hui pour toute la séance).
