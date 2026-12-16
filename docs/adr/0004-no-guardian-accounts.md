# ADR 0004 — Pas de compte parent

## Statut

Accepté le 16 décembre 2026. Remplace l'[ADR 0001](0001-guardians-and-minors.md).

## Contexte

Le rôle `guardian` permettait à un parent de suivre plusieurs enfants et de gérer un enfant sans e-mail. Pour une petite académie, il compliquait l'inscription et obligeait à construire deux fois chaque page. Aucun compte de ce rôle n'existait.

## Décisions

- Les familles ont **un seul type de compte** : le compte élève. Le parent d'un enfant crée ce compte avec sa propre adresse e-mail et l'utilise directement.
- À l'inscription d'un élève de **moins de 18 ans**, le nom et le téléphone d'un parent sont obligatoires (`users.parent_name`, `users.parent_phone`). L'enseignante les voit sur la fiche de l'élève ; ils se modifient dans le profil.
- La migration `026` supprime `student_guardians`. Elle s'arrête s'il reste un compte parent.

## Conséquences

- Deux enfants ont deux comptes, donc deux adresses différentes (par exemple `parent+ali@gmail.com`).
- Le parent voit tout ce que voit l'élève, notes et devoirs compris.
- Le code supprimé reste dans l'historique Git (commit `fa0b8a0`).
