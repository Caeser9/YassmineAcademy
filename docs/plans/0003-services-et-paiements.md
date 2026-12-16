# Plan — Services, crédits et paiements

Statut : **codé**. Étapes 1 (services et prix), 2 (choix dans le profil), 3 (classes), 4 (crédits) et 5 (paiements) codées, avec les groupes ouverts, les demandes et les disponibilités : migrations `019` à `029`. Le rôle parent a été supprimé ensuite (migration `026`, ADR 0004) : les familles n'ont qu'un compte élève. Services et prix reçus le 12 décembre 2026.

## Demandes (réunion, notées le 12 décembre 2026)

1. À la création du profil, l'élève choisit **School support** ou **English course**. Pour English course, il choisit **individuel ou groupe**, puis **le service** qu'il veut.
2. À la création d'une classe, l'enseignante choisit **le service**, et le système ne propose que les élèves qui veulent ce service.

## Décisions déjà prises sur les paiements

- Tous les moyens de paiement manuels : espèces, mandat postal, virement, D17, Flouci. Pas de paiement en ligne : il n'y a pas encore de patente.
- Même méthode de paiement pour le soutien et la formation.
- Absence sans prévenir au moins 12 h avant : la séance est due.
- Les crédits n'expirent pas pour le moment.
- Sans crédit, l'élève ne peut pas rejoindre la séance ; l'enseignante peut l'autoriser au cas par cas.
- Durée d'une séance : 1 h 30 proposée pour le soutien scolaire, 1 h pour les cours d'anglais. L'enseignante peut la changer pour chaque créneau.
- Un élève peut suivre plusieurs services en même temps. Il peut donc être dans plusieurs classes, une par service.

## Services et prix (reçus)

Prix en dinars tunisiens, **par séance** (compris comme : par élève).

**Soutien scolaire** : pas de service, le prix dépend du niveau scolaire. Toujours en groupe.

| Niveau | Prix |
|---|---|
| Primaire | 20 DT |
| Collège | 22 DT |
| Secondaire | 25 DT |
| Baccalauréat | 30 DT |

**Cours d'anglais**

| Service | Contenu | Individuel | Groupe |
|---|---|---|---|
| General English | Grammar and vocabulary ; reading and writing ; listening comprehension ; all proficiency levels | 40 DT | 30 DT |
| Speaking Club | Everyday conversations ; pronunciation ; fluency and confidence ; discussion sessions | 40 DT | 30 DT |
| Exam Preparation | IELTS / TOEFL preparation ; mock tests and feedback | 45 DT | 35 DT |
| Professional English | English for work ; job interviews ; business communication ; presentations and public speaking | 45 DT | 35 DT |

## Proposé, à valider

- La méthode commune est un pack de séances : un crédit = une séance.
- L'enseignante gère la liste des services elle-même (ajouter, modifier, archiver). Un service utilisé s'archive, il ne se supprime pas.
- Un service de cours d'anglais a un prix par format ; le soutien a un prix par niveau. L'enseignante peut modifier les deux.
- Les crédits sont liés à ce qui a été acheté (service et format, ou niveau), car les prix diffèrent.
- Un prix modifié ne change pas les achats déjà faits.
- L'élève peut demander un autre service plus tard ; s'il est déjà dans une classe, l'enseignante décide du changement.
- Le filtre des élèves porte sur le service **et** le format. L'enseignante voit combien d'élèves attendent chaque service.

## Écart avec le code actuel

- L'élève choisit ses services (étape 2), mais la classe n'est pas encore liée à un service : elle a `track`, `format` et `school_stage`.
- La base limite encore chaque élève à une seule classe active.
- Les candidats d'une classe sont filtrés par parcours seulement ; le cycle et le format servent juste au tri.
- Les élèves s'ajoutent après la création de la classe, depuis la page de la classe.
- Les classes existantes n'ont pas de service : l'enseignante devra le choisir.
- La liste des élèves de l'enseignante ne montre que ceux qui ont déjà eu une classe ou une séance : un nouvel élève en attente n'y apparaît pas.

## Étapes

1. Services : catalogue, prix et page de gestion pour l'enseignante.
2. Profil : choix du service par l'élève ; rattrapage des profils existants.
3. Classes : choix du service, filtre des élèves, contrôle en base.
4. Crédits : solde, retrait à chaque séance, bouton « Je serai absent ». Le service d'une classe reste modifiable : les crédits déjà retirés passent au nouveau service. Les crédits s'ajoutent en confirmant un paiement, ou à la main pour une correction.
5. Paiements : coordonnées de paiement, déclaration, confirmation, reçus. Nombre libre de séances au prix actuel, sans pack ni remise automatique ; l'enseignante peut ajuster le montant.

Chaque étape comprend ses tests de bout en bout.
