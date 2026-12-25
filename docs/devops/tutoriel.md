# De Git au monitoring : le tutoriel complet

Tu écris du code, tu fais `git push`, et tout le reste est automatique : tests, images, essai complet, installation sur le serveur, surveillance et alertes.

```
 git push ──> GitHub ──> Jenkins (ton ordinateur, dans Docker)
                           1. types et 36 tests
                           2. images Docker de l'API et du site
                           3. essai complet : HTTPS, sauvegarde, restauration, retour en arrière
                           4. installation par SSH
                                   │
                                   ▼
                         Serveur (VPS)
                           Caddy (HTTPS) ──> site + API ──> PostgreSQL et fichiers
                           Prometheus ──> Grafana (tableau de bord)
                                    └──> Alertmanager ──> e-mail
                           chaque nuit : sauvegarde chiffrée ──> Backblaze
```

| Partie | Étapes | Coût |
|---|---|---|
| A. Git | 1 | gratuit |
| B. Jenkins | 2 à 4 | gratuit |
| C. Serveur | 5 à 8 | première dépense |
| D. Mise en ligne | 9 à 12 | gratuit |
| E. Sauvegarde et monitoring | 13 à 15 | gratuit au début |
| F. Vivre avec | 16 à 18 | gratuit |

**Les parties A et B se font dès maintenant**, sans serveur : Jenkins teste déjà ton code et fabrique les images. Suis les étapes dans l'ordre, et ne passe à la suivante que si la vérification ✅ est bonne.

### Les outils, en une phrase

| Outil | À quoi il sert |
|---|---|
| **Git** | Garde l'historique du code |
| **GitHub** | Garde une copie de cet historique en ligne |
| **Docker** | Emballe le site dans une « image » qui tourne partout pareil |
| **Jenkins** | Le robot : il lit le fichier `Jenkinsfile` et exécute ses étapes |
| **Caddy** | Reçoit les visiteurs en HTTPS |
| **Prometheus** | Relève les mesures toutes les 30 secondes |
| **Grafana** | Dessine ces mesures |
| **Alertmanager** | T'écrit quand quelque chose ne va pas |

### Budget (prix vus le 21 décembre 2026, à vérifier au moment de l'achat)

| Quoi | Prix |
|---|---|
| Serveur OVHcloud VPS-1 (2 cœurs, 4 Go, 40 Go) | à partir de 15,375 DT TTC par mois |
| Domaine `.tn` | 15,458 DT TTC la première année |
| Jenkins, Prometheus, Grafana | gratuits |
| Sauvegardes Backblaze B2 | gratuit jusqu'à 10 Go |
| **Total première année** | **environ 200 DT** |

Le site et le monitoring ensemble utilisent moins de 1 Go de mémoire : le petit serveur suffit. Jenkins reste sur ton ordinateur, car fabriquer les images demande beaucoup plus de puissance.

> **Règles d'or.** Aucun mot de passe dans Git, dans un e-mail ou dans une conversation. Aucun mot de passe de ton ordinateur de développement réutilisé en ligne.

---

# Partie A. Git

## Étape 1. Enregistrer et envoyer son travail

Git garde des photos du projet, les **commits**. `main` est la version officielle : **tout ce qui arrive sur `main` part vers Jenkins**.

Les commandes de tous les jours, dans le dossier du projet :

| Commande | Effet |
|---|---|
| `git status` | Montre ce qui a changé |
| `git diff` | Montre les lignes changées |
| `git add -A` | Prépare tous les changements |
| `git commit -m "Ajoute les rappels"` | Prend la photo, avec un message clair |
| `git push` | Envoie sur GitHub, ce qui réveille Jenkins |
| `git pull` | Récupère ce qui est sur GitHub |
| `git log --oneline -10` | Les dix derniers commits |

Pour un gros changement, travaille à part, puis ramène-le sur `main` quand il est prêt :

```powershell
git switch -c paiement-en-ligne
```

Après tes commits :

```powershell
git switch main
```

```powershell
git merge paiement-en-ligne
```

**Annuler un commit déjà envoyé** : `git revert IDENTIFIANT`, puis `git push`. Git crée un commit inverse, et l'historique reste intact. N'utilise pas `git push --force` sur `main`.

Avant d'envoyer, `git status` ne doit montrer ni `.env`, ni clé, ni justificatif de paiement. Le fichier `.gitignore` les bloque déjà.

✅ **Vérification** : ton dernier commit apparaît sur https://github.com/Caeser9/YassmineAcademy, et le dépôt porte la mention **Private**. Active aussi la double authentification de ton compte GitHub.

---

# Partie B. Jenkins

Il te faut Docker Desktop démarré, et environ 15 Go libres. Toutes les commandes se lancent dans le dossier du projet.

## Étape 2. Les clés de Jenkins

Jenkins a besoin de deux clés : une pour **lire** le code sur GitHub, une pour **installer** sur le serveur. Pour chacune, appuie deux fois sur Entrée quand une phrase secrète est demandée : un robot ne peut pas la taper.

```powershell
ssh-keygen -t ed25519 -f jenkins\secrets\github -C "jenkins-lecture"
```

```powershell
ssh-keygen -t ed25519 -f jenkins\secrets\server -C "jenkins-installation"
```

Donne la première à GitHub. Copie sa partie publique :

```powershell
Get-Content jenkins\secrets\github.pub | Set-Clipboard
```

Sur GitHub, dans le dépôt : **Settings > Deploy keys > Add deploy key**. Colle la clé, nomme-la « Jenkins », et **ne coche pas** « Allow write access ».

✅ **Vérification** : la réponse contient « successfully authenticated ».

```powershell
ssh -i jenkins\secrets\github -o IdentitiesOnly=yes -T git@github.com
```

## Étape 3. Démarrer Jenkins

1. Copie les réglages, puis ouvre-les. **Si tu as déjà utilisé le mode local, `jenkins/.env` existe : ne le copie pas**, passe directement au point 2.

   ```powershell
   Copy-Item jenkins\.env.example jenkins\.env
   ```

   ```powershell
   notepad jenkins\.env
   ```

   Remplis seulement `JENKINS_ADMIN_PASSWORD` (nouveau, long, lettres et chiffres uniquement). Laisse `DEPLOY=off` : il n'y a pas encore de serveur.

2. Démarre (quelques minutes la première fois) :

   ```powershell
   docker compose -f jenkins/compose.yml up -d --build
   ```

3. Ouvre http://localhost:8080. Utilisateur : `admin`, avec ton mot de passe. Le projet **yassmine** est déjà créé : toute la configuration est dans `jenkins/casc.yaml`.

4. Attends 2 minutes. Jenkins voit le code sur GitHub et démarre tout seul. Clique sur le numéro du passage, puis sur **Pipeline Overview** pour suivre les étapes. **Console Output** montre tous les détails.

✅ **Vérification** : « Vérifications », « Images » et « Essai complet » sont verts, « Installation » est ignorée. Compte environ 5 minutes la première fois, puis environ 2 minutes.

Jenkins n'est visible que depuis ton ordinateur. Il a son propre Docker : il ne touche pas à tes autres conteneurs. Il redémarre avec Docker Desktop. S'il était éteint pendant un `git push`, il rattrape à son réveil.

## Étape 4. Comprendre le script

Tout est dans `Jenkinsfile`, à la racine du projet :

| Étape | Ce qui se passe | Si elle échoue |
|---|---|---|
| Dépendances | Installe les bibliothèques | Rien n'est envoyé |
| Vérifications | Types et 36 tests, en même temps | Rien n'est envoyé |
| Images | API et site, en même temps | Rien n'est envoyé |
| Essai complet | Installe le site dans Jenkins, sauvegarde, restaure, casse une version exprès | Rien n'est envoyé |
| Accord | Attend ton clic (**Paused for Input**), seulement si `DEPLOY=ask` | Rien n'est envoyé |
| Installation | Sauvegarde, installe, met à jour le monitoring | L'ancienne version revient seule |
| Contrôle en ligne | Visite le vrai site, comme un élève | Tu reçois un e-mail |

Le réglage `DEPLOY` de `jenkins/.env` décide de la fin :

| Valeur | Effet |
|---|---|
| `off` | Teste et fabrique, n'installe jamais |
| `ask` | Attend ton clic sur **Installer** (30 minutes au maximum) |
| `auto` | Installe dès que tout est vert |

**Exercice conseillé** : sur `main`, change un résultat attendu dans `apps/api/scripts/e2e.ts`, envoie, regarde Jenkins passer au rouge, puis annule avec `git revert`. Tu auras vu la protection fonctionner.

---

# Partie C. Le serveur

> Le serveur héberge déjà d'autres sites derrière nginx ? Suis [serveur-partage.md](serveur-partage.md) à la place des étapes 6 à 11.

> Attends d'avoir validé le budget avant l'étape 6 : c'est la première dépense.

## Étape 5. Un gestionnaire de mots de passe

Prends Bitwarden (gratuit) ou un autre. Crée un dossier « YassmineAcademy » pour y ranger, au fil des étapes :

- [ ] mot de passe de Jenkins et compte OVHcloud ;
- [ ] les secrets du serveur (étape 9), dont `TOTP_ENCRYPTION_KEY` ;
- [ ] `RESTIC_PASSWORD` : sans lui, **aucune sauvegarde n'est lisible** ;
- [ ] clés Backblaze et mot de passe d'application Gmail ;
- [ ] mot de passe de l'enseignante et ses codes de secours.

✅ **Vérification** : tu arrives à l'ouvrir sur ton téléphone.

## Étape 6. Acheter le serveur et le domaine

1. **Clé SSH**, sur ton ordinateur (PowerShell). Elle remplace le mot de passe pour entrer sur le serveur. Choisis une phrase secrète quand elle est demandée.

   ```powershell
   ssh-keygen -t ed25519 -f "$HOME\.ssh\yassmine" -C "mon-ordinateur"
   ```

   Affiche la partie publique, celle qu'on peut donner :

   ```powershell
   Get-Content "$HOME\.ssh\yassmine.pub"
   ```

2. **Serveur** : sur [ovhcloud.com/fr-tn/vps](https://www.ovhcloud.com/fr-tn/vps/), prends VPS-1, **Ubuntu LTS** (24.04 ou plus récent), et un centre de données en Europe. Colle la clé publique si la commande le propose. OVHcloud t'envoie l'**adresse IP** et l'utilisateur, en général `ubuntu`.
3. **Domaine** : achète-le au même endroit. Le `.tn` est réservé aux personnes tunisiennes ou résidentes et aux sociétés tunisiennes. Le `.com` n'a pas cette condition.
4. **DNS** : dans l'espace client, domaine > **Zone DNS**. Supprime les lignes `A` et `AAAA` existantes pour ces deux noms, puis ajoute :

   | Type | Nom | Valeur |
   |---|---|---|
   | A | (vide) | l'adresse IP du serveur |
   | A | www | l'adresse IP du serveur |

✅ **Vérification** (cela peut prendre quelques heures). Les deux commandes donnent l'IP du serveur :

```powershell
nslookup TON-DOMAINE 1.1.1.1
```

```powershell
nslookup www.TON-DOMAINE 1.1.1.1
```

## Étape 7. Entrer et fermer les portes

Dans la suite, remplace `IP_DU_SERVEUR` par la vraie adresse.

1. Connecte-toi. Au premier accès, réponds `yes`. Si OVHcloud a donné un mot de passe temporaire, il te le fait changer.

   ```powershell
   ssh -i "$HOME\.ssh\yassmine" ubuntu@IP_DU_SERVEUR
   ```

   Si la clé n'a pas été ajoutée à l'achat, envoie-la depuis ton ordinateur, puis reconnecte-toi :

   ```powershell
   Get-Content "$HOME\.ssh\yassmine.pub" | ssh ubuntu@IP_DU_SERVEUR "mkdir -p ~/.ssh && chmod 700 ~/.ssh && tr -d '\r' >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys"
   ```

2. **Sur le serveur**, mets à jour, règle l'heure et installe les protections :

   ```bash
   sudo apt update && sudo apt full-upgrade -y
   sudo timedatectl set-timezone Africa/Tunis
   sudo apt install -y ufw fail2ban unattended-upgrades curl ca-certificates
   sudo systemctl enable --now fail2ban
   sudo dpkg-reconfigure -plow unattended-upgrades    # réponds Oui
   ```

3. Le pare-feu ne laisse entrer que SSH et le web. Garde cet ordre, sinon tu te fermes la porte :

   ```bash
   sudo ufw allow OpenSSH
   sudo ufw allow 80/tcp
   sudo ufw allow 443
   sudo ufw enable
   ```

4. Un peu de mémoire de secours sur le disque :

   ```bash
   sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
   echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
   ```

5. Interdis les mots de passe en SSH, **seulement si tu viens d'entrer avec la clé** :

   ```bash
   printf 'PasswordAuthentication no\nPermitRootLogin no\n' | sudo tee /etc/ssh/sshd_config.d/00-yassmine.conf
   sudo sshd -t && sudo systemctl restart ssh
   ```

✅ **Vérification** : **garde cette fenêtre ouverte** et connecte-toi dans une deuxième. Si elle entre, tout va bien. Sinon, dans la première : `sudo rm /etc/ssh/sshd_config.d/00-yassmine.conf && sudo systemctl restart ssh`.

## Étape 8. Installer Docker et l'utilisateur de déploiement

1. Docker, depuis son dépôt officiel :

   ```bash
   sudo install -m 0755 -d /etc/apt/keyrings
   sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
   sudo chmod a+r /etc/apt/keyrings/docker.asc
   echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo $VERSION_CODENAME) stable" | sudo tee /etc/apt/sources.list.d/docker.list
   sudo apt update && sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
   ```

2. L'utilisateur `deploy` installe les versions. Il n'a pas `sudo`, mais l'accès à Docker est presque aussi puissant : protège sa clé.

   ```bash
   sudo adduser --disabled-password --gecos "" deploy
   sudo usermod -aG docker deploy
   sudo install -d -m 700 -o deploy -g deploy /home/deploy/.ssh /opt/yassmine
   sudo install -m 600 -o deploy -g deploy ~/.ssh/authorized_keys /home/deploy/.ssh/authorized_keys
   sudo reboot
   ```

✅ **Vérification**, une minute plus tard depuis ton ordinateur. Tu dois lire « Hello from Docker! » :

```powershell
ssh -i "$HOME\.ssh\yassmine" deploy@IP_DU_SERVEUR "docker run --rm hello-world"
```

---

# Partie D. La mise en ligne

## Étape 9. Les réglages secrets

1. **Gmail** : sur le compte Google qui enverra les e-mails, active la validation en deux étapes, puis crée un [mot de passe d'application](https://myaccount.google.com/apppasswords) nouveau, réservé à la production.
2. Depuis le dossier du projet, copie le modèle :

   ```powershell
   scp -i "$HOME\.ssh\yassmine" deploy/.env.example deploy@IP_DU_SERVEUR:/opt/yassmine/.env
   ```

3. Connecte-toi en `deploy` et fabrique les secrets **sur le serveur** :

   ```powershell
   ssh -i "$HOME\.ssh\yassmine" deploy@IP_DU_SERVEUR
   ```

   ```bash
   cd /opt/yassmine && chmod 600 .env
   sed -i "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(openssl rand -hex 32)|" .env
   sed -i "s|^AUTH_TOKEN_SECRET=.*|AUTH_TOKEN_SECRET=$(openssl rand -base64 32)|" .env
   sed -i "s|^TOTP_ENCRYPTION_KEY=.*|TOTP_ENCRYPTION_KEY=$(openssl rand -base64 32)|" .env
   sed -i "s|^GRAFANA_PASSWORD=.*|GRAFANA_PASSWORD=$(openssl rand -hex 16)|" .env
   nano .env
   ```

4. Dans `nano`, remplis `DOMAIN` (sans `https://` ni `www`), `GMAIL_SMTP_USER`, `GMAIL_SMTP_APP_PASSWORD` et `ALERT_EMAIL` (ton adresse, pour les alertes). Enregistre avec Ctrl+O, Entrée, puis Ctrl+X.
5. Copie les quatre secrets fabriqués dans ton gestionnaire de mots de passe.

> Lance le point 3 **une seule fois**. Après la première installation, changer `POSTGRES_PASSWORD` dans ce fichier ne change pas celui de la base : l'API ne pourrait plus s'y connecter.

✅ **Vérification** : cette commande n'affiche rien, donc aucune valeur n'est vide.

```bash
grep -E '^[A-Z_]+=$' .env
```

## Étape 10. Relier Jenkins au serveur

1. Autorise la clé de Jenkins sur le serveur :

   ```powershell
   Get-Content jenkins\secrets\server.pub | ssh -i "$HOME\.ssh\yassmine" deploy@IP_DU_SERVEUR "tr -d '\r' >> ~/.ssh/authorized_keys"
   ```

2. Note l'identité du serveur. Si une autre machine prenait sa place, Jenkins refuserait de lui parler :

   ```powershell
   $cle = ssh -i "$HOME\.ssh\yassmine" deploy@IP_DU_SERVEUR "cut -d' ' -f1,2 /etc/ssh/ssh_host_ed25519_key.pub"; [IO.File]::WriteAllText("$PWD\jenkins\secrets\known_hosts", "IP_DU_SERVEUR $cle`n")
   ```

3. Dans `jenkins/.env`, remplis :

   | Réglage | Valeur |
   |---|---|
   | `DEPLOY` | `ask` pour commencer |
   | `DOMAIN` | ton domaine, sans `https://` |
   | `SERVER_HOST` | l'adresse IP du serveur |
   | `ALERT_EMAIL` | ton adresse |
   | `GMAIL_SMTP_USER`, `GMAIL_SMTP_APP_PASSWORD` | les mêmes qu'à l'étape 9 |

4. Applique :

   ```powershell
   docker compose -f jenkins/compose.yml up -d
   ```

✅ **Vérification** : la réponse est `deploy`.

```powershell
docker compose -f jenkins/compose.yml exec jenkins sh -c 'install -m 600 /run/keys/server /tmp/k; ssh -i /tmp/k -o UserKnownHostsFile=/run/keys/known_hosts deploy@$SERVER_HOST whoami; rm /tmp/k'
```

## Étape 11. La première installation

1. Vérifie que le DNS de l'étape 6 répond : Caddy en a besoin pour le certificat.
2. Dans Jenkins : **yassmine > Build Now** (Lancer un build).
3. Au bout de 2 minutes environ, Jenkins attend ton accord : ouvre le passage en cours, puis **Paused for Input** dans le menu de gauche, et clique sur **Installer**. Le premier envoi des images peut être long selon ta connexion. Ensuite, seuls les morceaux changés partent.

✅ **Vérification** :

- toutes les étapes sont vertes ;
- `https://TON-DOMAINE` affiche l'accueil avec un cadenas ;
- `http://` et `www.` mènent à la même adresse ;
- les 4 services s'affichent : l'API et la base fonctionnent.

Quand tu auras confiance, mets `DEPLOY=auto` et relance la commande du point 4 de l'étape 10.

## Étape 12. Le compte de l'enseignante

La base en ligne est neuve : elle ne contient aucun de tes essais.

```bash
cd /opt/yassmine && ./create-teacher.sh
```

1. Réponds aux questions. Choisis un **nouveau** mot de passe, jamais utilisé ailleurs.
2. Ouvre l'e-mail reçu et confirme l'adresse. Cela prouve aussi que l'envoi d'e-mails marche.
3. Connecte-toi sur le site et active la double vérification (**Two-step verification**). Range les codes de secours dans le gestionnaire.
4. Remplis les prix (**Services**), les moyens de paiement (**Payments**) et les disponibilités.

✅ **Vérification** : déconnecte-toi puis reconnecte-toi. Le code à 6 chiffres est demandé.

**Changer de compte enseignante** (nouvelle adresse e-mail) : `./create-teacher.sh --replace`. Les classes, les services, les prix et les paiements restent. L'ancienne adresse et l'ancien mot de passe ne marchent plus ; il faut confirmer la nouvelle adresse, puis activer de nouveau la double vérification.

**Ajouter un deuxième compte sur le même espace** : `./create-teacher.sh --add`. Cette personne voit et gère tout, comme le compte principal, avec sa propre adresse, son mot de passe et sa double vérification. Les deux comptes reçoivent les notifications dans le site ; les e-mails vont au compte principal. Pour fermer cet accès : `./create-teacher.sh --remove`.

---

# Partie E. Sauvegarde et monitoring

## Étape 13. Les sauvegardes

La sauvegarde hebdomadaire de l'hébergeur ne suffit pas : tu pourrais perdre 7 jours, et elle est au même endroit que le serveur. Celle-ci part chaque nuit ailleurs, **chiffrée avant de quitter le serveur**.

1. Sur [backblaze.com](https://www.backblaze.com/cloud-storage), crée un compte en choisissant la région **EU Central**, puis un bucket **privé**. Note son *Endpoint*.
2. **Application Keys > Add a New Application Key**, limitée à ce bucket, en lecture et écriture. La clé ne s'affiche qu'une fois.
3. Sur [healthchecks.io](https://healthchecks.io), crée un contrôle : période 1 jour, tolérance 3 heures. Copie son adresse. Il t'écrit si une nuit passe sans sauvegarde.
4. Copie le modèle, puis remplis-le sur le serveur :

   ```powershell
   scp -i "$HOME\.ssh\yassmine" deploy/backup.env.example deploy@IP_DU_SERVEUR:/opt/yassmine/backup.env
   ```

   ```bash
   cd /opt/yassmine && chmod 600 backup.env
   sed -i "s|^RESTIC_PASSWORD=.*|RESTIC_PASSWORD=$(openssl rand -hex 32)|" backup.env
   nano backup.env
   ```

   Dans `RESTIC_REPOSITORY`, mets ton *Endpoint* et le nom du bucket. **Copie `RESTIC_PASSWORD` dans ton gestionnaire tout de suite.**

5. Première sauvegarde, puis essai de restauration (il ne change rien aux vraies données) :

   ```bash
   ./backup.sh
   ./restore.sh --test
   ```

6. Chaque nuit à 3 h 30 :

   ```bash
   (crontab -l 2>/dev/null; echo '30 3 * * * /opt/yassmine/backup.sh >> /opt/yassmine/backup.log 2>&1') | crontab -
   ```

✅ **Vérification** : `./restore.sh --test` finit par « The backup can be restored », et le contrôle Healthchecks est vert. Reviens voir demain matin.

Les 7 derniers jours, 4 semaines et 6 mois sont gardés. Une donnée supprimée du site disparaît donc des sauvegardes au bout de 6 mois environ : écris-le dans la page Protection des données.

## Étape 14. Le monitoring

Il est **déjà installé** : Jenkins l'a démarré après le site. Il n'est pas visible sur Internet, donc on y entre par un tunnel SSH.

1. Ouvre le tunnel depuis ton ordinateur, et laisse la fenêtre ouverte :

   ```powershell
   ssh -i "$HOME\.ssh\yassmine" -N -L 3001:127.0.0.1:3001 deploy@IP_DU_SERVEUR
   ```

2. Ouvre http://localhost:3001. Utilisateur : `admin`, mot de passe : `GRAFANA_PASSWORD` de l'étape 9.

Le tableau de bord montre l'état du site et de l'API, l'âge de la dernière sauvegarde, le certificat, le temps de réponse, les visites et les erreurs, le processeur, la mémoire, le disque et la base.

Les alertes que tu recevras par e-mail (`deploy/monitoring/alerts.yml`) :

| Alerte | Se déclenche |
|---|---|
| Le site ou l'API ne répond plus | après 2 minutes |
| La base ne répond plus | après 2 minutes |
| Des visiteurs voient des erreurs | plus de 5 en 10 minutes |
| Le site est lent | plus de 3 secondes en moyenne |
| Le disque dépasse 80 %, ou il reste moins de 10 % de mémoire | après 10 minutes |
| Pas de sauvegarde | depuis plus de 30 heures |
| Le certificat expire | dans moins de 14 jours |

Chaque e-mail dit quoi faire. Une panne qui dure est rappelée toutes les 12 heures, et un message « Résolu » arrive à la fin.

✅ **Vérification** : provoque une vraie alerte, hors cours. Sur le serveur :

```bash
cd /opt/yassmine && export TAG=$(cat .release)
docker compose stop api
```

Grafana passe au rouge, et l'e-mail arrive en 3 à 4 minutes. Relance ensuite :

```bash
docker compose start api
```

Si l'e-mail n'arrive pas : `docker logs --tail 20 monitoring-alertmanager-1`.

## Étape 15. Une surveillance de l'extérieur

Si le serveur entier s'arrête, son monitoring s'arrête avec lui et ne peut pas te prévenir. Sur [uptimerobot.com](https://uptimerobot.com), crée deux contrôles HTTP(s) avec alerte par e-mail :

- `https://TON-DOMAINE/`
- `https://TON-DOMAINE/api/v1/public/offer`

✅ **Vérification** : les deux contrôles sont verts.

---

# Partie F. Vivre avec

## Étape 16. Publier une modification

1. Modifie et essaie sur ton ordinateur (`pnpm dev`).
2. `git add -A`, `git commit -m "…"`, puis `git push`.
3. Jenkins fait le reste. Le site est coupé moins de quelques secondes : évite quand même les heures de cours.

**Revenir en arrière**

- La bonne méthode : `git revert IDENTIFIANT`, puis `git push`.
- En urgence, directement sur le serveur, avec l'identifiant complet de l'une des cinq dernières versions :

  ```bash
  cd /opt/yassmine && docker images localhost:5000/yassmine-api
  ./deploy.sh IDENTIFIANT_COMPLET
  ```

Ces retours concernent le code, pas la base. Si la version récente a modifié la structure de la base, demande avant.

## Étape 17. En cas de problème

**Jenkins** (sur ton ordinateur)

| Problème | Que faire |
|---|---|
| http://localhost:8080 ne répond pas | Démarre Docker Desktop, puis `docker compose -f jenkins/compose.yml up -d` |
| Il ne voit pas les nouveaux commits | Dans Jenkins : yassmine > **Git Polling Log**. Vérifie la clé de l'étape 2 |
| Une étape est rouge | Ouvre-la : la dernière ligne avant l'arrêt donne la cause |
| J'ai modifié `jenkins/.env` | `docker compose -f jenkins/compose.yml up -d` |
| J'ai modifié `casc.yaml` ou les plugins | La même commande avec `--build` |
| « Host key verification failed » | Le serveur a changé. Si c'est toi qui l'as réinstallé, refais le point 2 de l'étape 10. Sinon, n'installe rien et cherche pourquoi |

**Serveur** : connecte-toi en `deploy`, puis `cd /opt/yassmine && export TAG=$(cat .release)`

| Problème | Que faire |
|---|---|
| Le site ne répond plus | `docker compose ps`, puis `docker compose up -d` |
| Comprendre une erreur | `docker compose logs --tail 100 api` (ou `web`, `db`, `caddy`) |
| Les e-mails ne partent pas | `docker compose logs api \| grep email_delivery_failed`. Vérifie le mot de passe d'application, sinon essaie `GMAIL_SMTP_PORT=587` |
| J'ai modifié `.env` | `docker compose up -d`, puis `./monitoring/start.sh` |
| Disque plein | `df -h`, puis `docker system df`. `docker image prune -a` seulement si le serveur ne sert qu'à YassmineAcademy |
| Données perdues ou abîmées | `./restore.sh` : il demande confirmation et garde l'ancienne base |
| Serveur perdu | Nouveau serveur, étapes 7 à 10 avec les **anciens** secrets dans `.env` et `backup.env`. Puis Build Now et `./restore.sh` |

Une commande interdite sur le serveur : `docker compose down -v`. Le `-v` **efface la base et les fichiers**.

## Étape 18. L'entretien

**Chaque mois (20 minutes)**

- [ ] Serveur, en `ubuntu` et hors cours : `sudo apt update && sudo apt full-upgrade -y`, puis `sudo reboot` ;
- [ ] `./restore.sh --test` ;
- [ ] correctifs de PostgreSQL et de Caddy : `cd /opt/yassmine && export TAG=$(cat .release)`, puis `docker compose pull db caddy && docker compose up -d` ;
- [ ] Jenkins : `docker compose -f jenkins/compose.yml build --pull --no-cache`, puis `up -d` ;
- [ ] un regard sur Grafana : disque et mémoire du mois.

**Chaque année** : domaine et serveur (active le renouvellement automatique), et nouvelles clés si quelqu'un d'autre y a eu accès.

---

# Avant d'inviter la première famille

- [ ] `apps/web/src/lib/site.ts` rempli : responsable, adresse, contacts, hébergeur et pays, remboursement, durée de conservation.
- [ ] Pages légales relues par un professionnel, puis `legalDraft: false`.
- [ ] Démarche INPDP faite. Un serveur en France veut dire que des données d'élèves, dont des mineurs, sortent de Tunisie : demande si une autorisation de transfert est nécessaire.
- [ ] Parcours complet essayé avec un vrai compte élève : inscription, paiement avec justificatif, confirmation, séance, devoir, mot de passe oublié.
- [ ] Rappel de séance reçu par e-mail, et pas dans les indésirables.
- [ ] Sauvegarde de la nuit présente, restauration essayée.
- [ ] Alerte de test reçue par e-mail.
- [ ] Essai sur un vrai téléphone.

## Ce qui a été vérifié, et ce qui ne l'est pas encore

Essayé le 21 décembre 2026, avec un dépôt Git et un serveur simulés dans Docker :

- un commit a tout déclenché seul, jusqu'à l'installation sur le serveur et au monitoring ;
- un essai en échec, puis une sauvegarde impossible, ont bien empêché l'installation ;
- le mode `ask` : Jenkins a attendu l'accord, puis installé en 18 secondes ;
- les 36 tests, la construction des images et l'essai complet dans Jenkins ;
- l'installation par SSH, avec la configuration et les images ;
- sauvegarde, restauration, version qui plante (retour en 14 secondes), redémarrage du serveur ;
- toutes les mesures, sauf le disque, que le serveur simulé ne permet pas de lire ;
- API coupée : tableau de bord au rouge et alerte déclenchée en 3 minutes.

**Pas encore essayé**, car il faut un vrai serveur ou de vrais comptes : la lecture du code sur GitHub par Jenkins, l'achat et le DNS, le certificat public, les commandes des étapes 7 et 8, l'envoi réel des e-mails par Gmail, et les sauvegardes vers Backblaze.
