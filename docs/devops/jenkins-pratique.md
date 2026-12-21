# Jenkins en pratique, sur ton ordinateur

Une heure d'exercices pour apprendre à utiliser Jenkins toi-même. **Ce mode n'installe rien en ligne et ne touche pas à ton Git** : tu peux te tromper sans risque.

Lance les commandes dans le dossier du projet, avec Docker Desktop ouvert.

## 1. Démarrer Jenkins

```powershell
powershell -ExecutionPolicy Bypass -File jenkins\local.ps1
```

Cette commande démarre Jenkins **et** lui donne l'état actuel de ton code. C'est la seule à retenir : relance-la après chaque modification. La première fois, elle fabrique Jenkins et prend quelques minutes.

## 2. Se connecter

1. Affiche ton mot de passe. Il est créé au premier démarrage :

   ```powershell
   Select-String JENKINS_ADMIN_PASSWORD jenkins\.env
   ```

2. Ouvre http://localhost:8080/job/yassmine/ et connecte-toi avec `admin` et ce mot de passe.

## 3. Suivre un passage

1. Jenkins démarre seul dans les 2 minutes. Pour ne pas attendre, clique sur **Build Now** dans le menu de gauche.
2. Clique sur le numéro qui apparaît (`#1`, `#2`…).
3. Ouvre **Pipeline Overview** pour voir les étapes avancer.

Compte environ 5 minutes la première fois, puis 1 à 2 minutes.

✅ **Vérification** : « Dépendances », « Vérifications », « Images » et « Essai complet » sont verts. « Installation » est ignorée, c'est normal.

## 4. Savoir lire Jenkins

| Où cliquer | Ce que tu y trouves |
|---|---|
| **Pipeline Overview** | Les étapes, en vert ou en rouge |
| **Console Output** | Tous les détails. En cas d'erreur, commence par la fin |
| **Changes** | Ce qui a changé depuis le passage précédent |
| **Git Polling Log** (page du projet) | Pourquoi Jenkins a démarré, ou non |

## 5. Exercice 1 : une modification normale

1. Dans `apps/web/src/app/page.tsx`, ligne 40, change un mot du titre et enregistre.
2. Relance la commande du point 1.
3. **Ne clique sur rien** : Jenkins démarre seul dans les 2 minutes.

✅ **Vérification** : tout est vert. Ta modification est prête à être publiée.

## 6. Exercice 2 : provoquer une erreur

1. Dans `apps/api/scripts/e2e.ts`, ligne 579, remplace `10` par `11` et enregistre.
2. Relance la commande du point 1.

✅ **Vérification** : « Vérifications » passe au **rouge** et la suite est ignorée. Dans **Console Output**, cherche le signe `✘` : il donne le nom du test et l'erreur. Une version cassée n'arrive donc jamais sur le site.

3. Remets `10`, enregistre et relance : tout redevient vert.

## 7. Exercice 3 : modifier le script toi-même

Dans `Jenkinsfile`, ajoute ceci juste avant `stage('Images')` :

```groovy
    stage('Mon étape') {
      steps { echo "Bonjour, version ${env.TAG}" }
    }
```

Relance la commande : ton étape apparaît dans Pipeline Overview.

| Mot | Sens |
|---|---|
| `stage('Nom')` | Une étape, avec le nom affiché |
| `steps { }` | Les actions de cette étape |
| `sh 'commande'` | Exécute une commande Linux |
| `parallel { }` | Fait plusieurs étapes en même temps |
| `when { }` | Fait l'étape seulement si une condition est vraie |

Retire ensuite ces lignes avec Ctrl+Z.

## 8. Arrêter et reprendre

```powershell
powershell -ExecutionPolicy Bypass -File jenkins\local.ps1 -Stop
```

Pour reprendre, relance la commande du point 1. L'historique est conservé.

## 9. Si ça bloque

| Problème | Solution |
|---|---|
| « Docker Desktop ne repond pas » | Ouvre Docker Desktop, attends qu'il soit prêt, puis recommence |
| La page ne s'ouvre pas | Attends une minute. Sinon : `docker logs --tail 30 jenkins-jenkins-1` |
| « Rien de nouveau depuis le dernier essai » | Ton fichier n'est pas enregistré. Pour relancer quand même : **Build Now** |
| Rouge sans raison claire | Relance avec **Build Now**. Si l'erreur revient, garde les 20 dernières lignes de Console Output |
| Tout recommencer à zéro | La commande ci-dessous efface l'historique de Jenkins, pas ton projet |

```powershell
docker compose -f jenkins/compose.yml -f jenkins/compose.local.yml down -v
```

## 10. Passer du mode local au vrai

Le mode local sert à apprendre et à vérifier. Pour l'automatisme complet, suis le deuxième guide : à partir de son étape 3, un simple `git push` suffit à déclencher Jenkins. Arrête d'abord le mode local (point 8). Ton fichier `jenkins/.env` est déjà créé : garde-le et complète-le.
