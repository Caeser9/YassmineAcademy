# Plan — Parcours, classes et programmes de cours

Statut : **implémenté** (migration `014_classes_and_courses`, ADR 0003). Décisions validées le 6 décembre 2026.

## Demandes

1. Supprimer le cours d'essai gratuit.
2. Deux parcours d'élèves :
   - **Soutien scolaire** (primaire, collège, secondaire) : toujours **en groupe**, 10 élèves maximum.
   - **Formation d'anglais** : **en groupe** (4 élèves maximum) ou **individuel**, au choix de l'élève.
3. L'enseignante dépose dès le départ le programme de cours : les **titres** sont visibles, le **contenu** s'ouvre séance après séance.

## Décisions

| Question | Décision |
|---|---|
| Essai gratuit | Supprimé partout (page, réservation, e-mails). Les essais passés restent dans l'historique. |
| Horaires | Fixés par l'enseignante pour tout : chaque classe a un horaire hebdomadaire, les séances sont générées automatiquement. |
| Programme | Rattaché à la **classe** : un groupe partage un programme ; un élève individuel a une classe d'un seul élève, donc son propre programme. |
| Déblocage | Le cours n°N s'ouvre quand la N-ième séance non annulée de la classe est **terminée** (heure de fin passée). |

## Hypothèses (à corriger si besoin)

- Le soutien scolaire porte sur l'**anglais**.
- Supports acceptés : PDF, images, Word, PowerPoint, audio MP3, 20 Mo maximum par fichier, plus un texte libre et des liens par cours.
- Les fichiers ne sont **pas** publics : ils sont servis par l'API seulement à l'enseignante et aux membres de la classe, et seulement une fois le cours débloqué.
- Un élève appartient à une seule classe active à la fois.
- Les parents voient la classe et les séances de leur enfant, mais pas encore le contenu des cours (décision ouverte, comme pour les notes).

## Modèle

```
users (élève)          + track ('support' | 'training'), school_stage ('primary' | 'middle' | 'secondary'), preferred_format ('group' | 'individual')
classes                 id, teacher_id, name, track, format ('group' | 'individual'), school_stage, capacity, time_zone,
                        starts_on, ends_on, archived_at
                        capacité : soutien = groupe ≤ 10 ; formation groupe ≤ 4 ; individuel = 1   (contraintes en base)
class_schedule_slots    class_id, weekday, starts_at (heure locale), duration_minutes
class_members           class_id, student_id, joined_at, left_at      (capacité vérifiée par trigger, 1 classe active par élève)
lessons                 + class_id ; une séance de classe est une leçon `paid` sans student_id
course_units            class_id, position, title, body (texte), created_at      — unique (class_id, position)
course_unit_files       unit_id, original_name, mime_type, size_bytes, storage_key
```

- **Génération des séances** : à la création d'une classe (ou d'un changement d'horaire), une séance est créée pour chaque créneau hebdomadaire entre `starts_on` et `ends_on`. La contrainte anti-chevauchement existante refuse les conflits avec une autre classe ; l'API renvoie alors les dates en conflit.
- **Déblocage** : calculé à la lecture, sans tâche planifiée : `rang du cours ≤ nombre de séances de la classe terminées et non annulées`.

## Étapes (un commit chacune, tests e2e à chaque étape)

1. Supprimer l'essai gratuit : routes `/booking/*`, `bookTrial` des parents, pages `book-trial` / `cancel-trial`, boutons de la page d'accueil et des tableaux de bord.
2. Parcours élève : choix soutien / formation (et cycle scolaire, ou groupe / individuel) à l'onboarding et à la création d'un enfant par un parent.
3. Classes : création, horaire, membres, génération des séances ; accès aux séances de classe pour les membres.
4. Programme de cours : cours ordonnés, texte, fichiers privés, déblocage.
5. Pages enseignante (Classes, programme) et élève (Mon cours).
6. Tests e2e, migration de la base de dev (sauvegarde avant), README et ADR 0003.

Hors périmètre : prix et crédits (sprints 2 et 7), présence par élève dans l'interface (le modèle la prépare).
