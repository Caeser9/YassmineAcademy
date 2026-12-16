# ADR 0001 — Comptes « guardian » et élèves mineurs

## Statut

Remplacé par l'[ADR 0004](0004-no-guardian-accounts.md) : le rôle parent a été supprimé (migration `026`).

## Contexte

Certains élèves sont mineurs. La loi et le bon sens exigent qu'un parent ou tuteur légal puisse gérer leur compte, tout en limitant les données collectées et en interdisant l'accès aux informations privées de l'enseignant.

## Décisions

### Seuil d'âge

- `GUARDIAN_AGE_THRESHOLD` (env, défaut **12**) : en dessous, l'élève n'a **aucun login** ; le tuteur gère le compte.
- Entre le seuil et 18 ans : l'élève a son propre compte et les tuteurs liés ont une **visibilité** (pas de gestion).
- 18 ans et plus : aucun tuteur ne peut être lié (vérifié à chaque accès, pas seulement à la liaison).
- Catégories exposées : `child` (< seuil), `minor` (seuil–17), `adult` (18+), calculées depuis `users.date_of_birth`.

### Modèle de données

- `student_guardians(guardian_id, student_id, relationship, status, consented_at, terms_version, …)` — many-to-many, statuts `pending` / `active` / `declined`.
- Élève < seuil : ligne `users` avec `role='student'`, **sans `credentials`** (impossible de se connecter), email synthétique `child-<uuid>@yassmine.invalid` (aucune adresse réelle collectée).
- `consented_at` + `terms_version` sur la liaison : le tuteur accepte les CGU pour l'enfant (< seuil) ou l'élève accepte la liaison (12–17).

### Flux de liaison

- **< seuil** : le tuteur crée le profil enfant (prénom, nom, date de naissance, objectif optionnel) → liaison `active` immédiate.
- **12–17 ans** : le tuteur saisit l'email du compte élève → liaison `pending` → l'élève accepte ou refuse depuis son dashboard. Une notification est créée côté élève.

### Autorisation

- `canView` : liaison `active` + élève < 18 ans → accès lecture aux **réservations/leçons** et **notifications**.
- `canManage` : `canView` + élève **sans login** (< seuil) → réservation, annulation, profil et test de niveau pour le compte de l'enfant.
- Un tuteur de 12–17 ans ne peut ni réserver, ni annuler, ni modifier le profil de l'élève.

### Données collectées pour les mineurs (minimisation)

| Donnée | < seuil | 12–17 ans | Remarque |
|---|---|---|---|
| Prénom, nom | ✅ | ✅ (compte élève) | Nécessaire pour identifier l'élève |
| Date de naissance | ✅ | ✅ (compte élève) | Sert à calculer la catégorie d'âge |
| Objectif d'apprentissage | optionnel | ✅ (compte élève) | Saisi par le tuteur ou l'élève |
| Fuseau horaire, langue | ✅ (hérités du tuteur) | ✅ | Préférences d'affichage |
| Email | ❌ (synthetic `.invalid`) | ✅ (compte élève) | Jamais d'email collecté pour un < seuil |
| Photo de profil | ❌ | optionnel | Non exposée aux tuteurs |
| Notes visibles (`shared_notes`) | ❌ | ❌ | Visibles par l'élève, pas par le tuteur (décision ouverte pour les < seuil) |
| Notes privées enseignant (`private_notes`) | ❌ | ❌ | Jamais renvoyées à un non-enseignant |
| Devoirs, vocabulaire, résultats du test | ❌ | ❌ | Réservés à l'élève et l'enseignant |

## Conséquences

- Les notes de leçon de l'enseignant (`lesson_notes`) ne sont plus visibles ni par les élèves ni par les tuteurs — elles restent un outil privé enseignant.
- `learning().notes` et `latestLessonNote` retournent désormais vide pour les élèves.
- **Mis à jour par l'ADR 0002** : `lesson_notes` est devenu `private_notes` (toujours privé) et une colonne `shared_notes` porte les notes destinées à l'élève, conformément au plan produit. `learning().notes` et `latestLessonNote` affichent ces notes visibles.
- Limite connue : un enfant géré qui fête ses 12 ans conserve un compte sans login ; une évolution (revendication de compte) est un travail futur.
- Un second tuteur pour un profil < seuil nécessite une invitation dédiée (non implémentée ; la table many-to-many le permet déjà).
