# Mettre YassmineAcademy en ligne : le tutoriel complet

Suis les étapes dans l'ordre. Chaque étape se termine par une vérification : **ne passe pas à la suivante tant qu'elle n'est pas bonne**.

| Partie | Étapes | Coût | Temps environ |
|---|---|---|---|
| A. Préparer | 1 à 2 | gratuit, faisable aujourd'hui | 1 h |
| B. Acheter et sécuriser le serveur | 3 à 5 | voir ci-dessous | 1 h 30 |
| C. Installer le site | 6 à 9 | gratuit | 1 h 30 |
| D. Sauvegarder et surveiller | 10 à 11 | gratuit au début | 1 h |
| E. Vivre avec | 12 à 14 | gratuit | quelques minutes par mois |

## Comprendre en deux minutes

```
 Élève ──HTTPS──> Caddy ──┬── /api ──> API ──> PostgreSQL (la base)
                          │             └────> fichiers (photos, cours, justificatifs)
                          └── le reste ──> site (Next.js)

 Ton ordinateur ──git push──> GitHub : tests, puis images ──bouton « Deploy »──> serveur
                                                             serveur ──chaque nuit──> sauvegarde chiffrée
```

- **Serveur (VPS)** : un ordinateur Linux loué, allumé jour et nuit.
- **Image Docker** : une version du site prête à démarrer, identique partout.
- **Caddy** : reçoit les visiteurs et gère le certificat HTTPS tout seul.
- **CI** : à chaque `git push`, GitHub lance les tests. Si un test échoue, rien n'est publié.
- **Déployer** : installer une nouvelle version sur le serveur.

### Budget (prix vus le 21 décembre 2026, à vérifier au moment de l'achat)

| Quoi | Prix |
|---|---|
| Serveur OVHcloud VPS-1 (2 cœurs, 4 Go, 40 Go, sauvegarde hebdomadaire incluse) | à partir de 15,375 DT TTC par mois |
| Domaine `.tn` chez OVHcloud | 15,458 DT TTC la première année |
| Sauvegardes Backblaze B2 | gratuit jusqu'à 10 Go |
| GitHub, Healthchecks.io, UptimeRobot | offres gratuites suffisantes |
| **Total première année** | **environ 200 DT** |

« À partir de » veut souvent dire avec un engagement de plusieurs mois. Regarde le montant total avant de payer.

Pourquoi OVHcloud : prix en dinars sur [ovhcloud.com/fr-tn](https://www.ovhcloud.com/fr-tn/vps/). Un autre hébergeur convient aussi (Ubuntu, 4 Go de mémoire, accès root). Attention à Hetzner : il [bloque le port 465](https://docs.hetzner.com/cloud/servers/faq/) utilisé pour les e-mails ; il faudrait mettre `GMAIL_SMTP_PORT=587`.

### Les fichiers déjà prêts dans le projet

| Fichier | Rôle |
|---|---|
| `Dockerfile` | Fabrique les deux images (API et site) |
| `deploy/compose.yml` | Décrit ce qui tourne sur le serveur |
| `deploy/Caddyfile` | HTTPS et répartition entre l'API et le site |
| `deploy/deploy.sh` | Installe une version, et revient à la précédente si elle ne démarre pas |
| `deploy/create-teacher.sh` | Crée le compte de l'enseignante |
| `deploy/backup.sh`, `deploy/restore.sh` | Sauvegarde et restauration |
| `deploy/smoke-test.sh` | Essai complet, lancé par GitHub seulement |
| `.github/workflows/` | Tests automatiques et bouton « Deploy » |

> **Règles d'or.** Aucun mot de passe dans Git, dans un e-mail ou dans une conversation. Aucun mot de passe réutilisé : ceux de ton ordinateur de développement ne vont jamais en production.

---

# Partie A. Préparer (gratuit)

## Étape 1. Envoyer le projet sur GitHub

1. Enregistre et envoie tout le travail (demande-le à Claude : « enregistre tout et pousse »).
2. Ouvre https://github.com/Caeser9/YassmineAcademy et l'onglet **Actions**.
3. Clique sur la ligne la plus récente. Deux blocs s'exécutent :
   - **test** : les types et tous les tests ;
   - **images** : fabrique les images, démarre le site complet en HTTPS sur une machine jetable, sauvegarde, restaure, puis vérifie le retour en arrière.

✅ **Vérification** : les deux blocs sont verts. S'il y a du rouge, ouvre l'étape rouge et donne les dernières lignes à Claude.

> Le dépôt doit rester **privé** : Settings > General, en bas de la page. Active aussi la double authentification de ton compte GitHub : il pourra installer du code sur le serveur.

## Étape 2. Choisir un gestionnaire de mots de passe

Prends Bitwarden (gratuit) ou un autre. Crée un dossier « YassmineAcademy ». Tu y rangeras, au fil des étapes :

- [ ] compte OVHcloud ;
- [ ] `TOTP_ENCRYPTION_KEY` et `AUTH_TOKEN_SECRET` ;
- [ ] `RESTIC_PASSWORD` : sans lui, **aucune sauvegarde n'est lisible** ;
- [ ] clés Backblaze B2 ;
- [ ] mot de passe d'application Gmail ;
- [ ] mot de passe de l'enseignante et ses codes de secours.

✅ **Vérification** : tu arrives à l'ouvrir sur ton téléphone.

---

# Partie B. Acheter et sécuriser le serveur

> Attends d'avoir validé le budget avant l'étape 3 : c'est la première dépense.

## Étape 3. Acheter le serveur et le domaine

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

## Étape 4. Entrer et fermer les portes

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

## Étape 5. Installer Docker et l'utilisateur de déploiement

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

# Partie C. Installer le site

## Étape 6. Les réglages secrets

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
   nano .env
   ```

4. Dans `nano`, remplis `DOMAIN` (sans `https://` ni `www`), `GMAIL_SMTP_USER` et `GMAIL_SMTP_APP_PASSWORD`. Enregistre avec Ctrl+O, Entrée, puis Ctrl+X.
5. Copie les trois secrets fabriqués dans ton gestionnaire de mots de passe.

> Lance le point 3 **une seule fois**. Après la première installation, changer `POSTGRES_PASSWORD` dans ce fichier ne change pas celui de la base : l'API ne pourrait plus s'y connecter.

✅ **Vérification** : cette commande n'affiche rien, donc aucune valeur n'est vide.

```bash
grep -E '^[A-Z_]+=$' .env
```

## Étape 7. Donner une clé à GitHub

1. Crée une clé réservée à GitHub, sur ton ordinateur. Appuie sur Entrée quand une phrase secrète est demandée : GitHub ne peut pas la taper.

   ```powershell
   ssh-keygen -t ed25519 -f "$HOME\.ssh\yassmine-github" -C "github-deploy"
   ```

2. Autorise-la sur le serveur :

   ```powershell
   Get-Content "$HOME\.ssh\yassmine-github.pub" | ssh -i "$HOME\.ssh\yassmine" deploy@IP_DU_SERVEUR "tr -d '\r' >> ~/.ssh/authorized_keys"
   ```

3. Récupère l'identité du serveur :

   ```powershell
   ssh-keyscan -t ed25519 IP_DU_SERVEUR
   ```

4. Sur GitHub : **Settings > Secrets and variables > Actions > New repository secret**. Crée ces trois secrets :

   | Nom | Valeur |
   |---|---|
   | `SSH_HOST` | l'adresse IP du serveur |
   | `SSH_KEY` | tout le contenu de `yassmine-github` (**sans** `.pub`), y compris les lignes BEGIN et END |
   | `SSH_KNOWN_HOSTS` | la ligne `IP_DU_SERVEUR ssh-ed25519 …` du point 3 |

   Pour copier la clé privée sans l'afficher :

   ```powershell
   Get-Content "$HOME\.ssh\yassmine-github" -Raw | Set-Clipboard
   ```

✅ **Vérification** : les trois noms apparaissent sur la page.

## Étape 8. La première installation

1. Vérifie que le DNS de l'étape 3 répond : Caddy en a besoin pour le certificat.
2. GitHub > **Actions > Deploy > Run workflow > Run workflow**.
3. Attends le vert, avec la ligne « Version … is online ».

✅ **Vérification** :

- `https://TON-DOMAINE` affiche l'accueil avec un cadenas ;
- `http://` et `www.` mènent à la même adresse ;
- les 4 services s'affichent sur l'accueil : l'API et la base fonctionnent.

Si le cadenas manque, regarde ce que dit Caddy (sur le serveur) :

```bash
cd /opt/yassmine && TAG=$(cat .release) docker compose logs --tail 50 caddy
```

## Étape 9. Le compte de l'enseignante

La base en ligne est neuve : elle ne contient aucun de tes essais.

```bash
cd /opt/yassmine && ./create-teacher.sh
```

1. Réponds aux questions. Choisis un **nouveau** mot de passe, jamais utilisé ailleurs.
2. Ouvre l'e-mail reçu et confirme l'adresse. Cela prouve aussi que l'envoi d'e-mails marche.
3. Connecte-toi sur le site et active la double vérification (**Two-step verification**). Range les codes de secours dans le gestionnaire.
4. Remplis les prix (**Services**), les moyens de paiement (**Payments**) et les disponibilités.

✅ **Vérification** : déconnecte-toi puis reconnecte-toi. Le code à 6 chiffres est demandé.

---

# Partie D. Sauvegarder et surveiller

## Étape 10. Les sauvegardes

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

## Étape 11. La surveillance

Sur [uptimerobot.com](https://uptimerobot.com), crée deux contrôles de type HTTP(s), avec alerte par e-mail :

| Adresse | Ce qu'elle prouve |
|---|---|
| `https://TON-DOMAINE/` | le site répond |
| `https://TON-DOMAINE/api/v1/public/offer` | l'API **et** la base répondent |

✅ **Vérification** : essaie une vraie alerte en arrêtant l'API, puis relance-la dès que l'e-mail arrive.

```bash
cd /opt/yassmine && export TAG=$(cat .release)
docker compose stop api
docker compose start api
```

---

# Partie E. Vivre avec

## Étape 12. Publier une modification

1. Modifie et essaie sur ton ordinateur.
2. Enregistre et pousse sur `main`.
3. Attends que **CI** soit vert.
4. **Actions > Deploy > Run workflow**. Le serveur sauvegarde, installe et vérifie. Si la nouvelle version ne démarre pas, l'ancienne revient seule.

Choisis un moment sans cours : le site est coupé un court instant.

**Revenir à une version précédente** : relance **Deploy** en collant l'identifiant complet (40 caractères) d'un ancien commit, déjà passé au vert. Attention, le retour concerne le code, pas la base : si la version récente a modifié la structure de la base, demande avant.

## Étape 13. En cas de problème

Commence toujours par te connecter en `deploy`, puis :

```bash
cd /opt/yassmine && export TAG=$(cat .release)
docker compose ps
```

| Problème | Que faire |
|---|---|
| Le site ne répond plus | `docker compose ps`, puis `docker compose up -d` |
| Comprendre une erreur | `docker compose logs --tail 100 api` (ou `web`, `db`, `caddy`) |
| Les e-mails ne partent pas | `docker compose logs api \| grep gmail`. Vérifie le mot de passe d'application, sinon essaie `GMAIL_SMTP_PORT=587` |
| J'ai modifié `.env` | `docker compose up -d` |
| Disque plein | `df -h`, puis `docker system df` et `docker image prune -a` |
| Données perdues ou abîmées | `./restore.sh` : il demande confirmation et garde l'ancienne base |
| Serveur perdu | Nouveau serveur, étapes 4 à 6, avec les **anciens** secrets dans `.env` et `backup.env`. Puis Deploy et `./restore.sh` |

Une commande interdite : `docker compose down -v`. Le `-v` **efface la base et les fichiers**.

## Étape 14. L'entretien

**Chaque mois (15 minutes)**

- [ ] `sudo apt update && sudo apt full-upgrade -y`, puis `sudo reboot` (en `ubuntu`, hors cours) ;
- [ ] `./restore.sh --test` ;
- [ ] `df -h` : le disque est rempli à moins de 80 % ;
- [ ] relancer **Deploy** : il récupère aussi les correctifs de Caddy et de PostgreSQL 18.

**Chaque année** : renouveler le domaine et le serveur (active le renouvellement automatique), et changer les clés si quelqu'un d'autre y a eu accès.

---

# Avant d'inviter la première famille

- [ ] `apps/web/src/lib/site.ts` rempli : responsable, adresse, contacts, hébergeur et pays, remboursement, durée de conservation.
- [ ] Pages légales relues par un professionnel, puis `legalDraft: false`.
- [ ] Démarche INPDP faite. Un serveur en France veut dire que des données d'élèves, dont des mineurs, sortent de Tunisie : demande si une autorisation de transfert est nécessaire.
- [ ] Parcours complet essayé avec un vrai compte élève : inscription, paiement avec justificatif, confirmation, séance, devoir, mot de passe oublié.
- [ ] Rappel de séance reçu par e-mail, et pas dans les indésirables.
- [ ] Sauvegarde de la nuit présente, restauration essayée.
- [ ] Essai sur un vrai téléphone.

## Ce qui a été vérifié, et ce qui ne l'est pas encore

Essayé le 21 décembre 2026 avec Docker, dans un environnement isolé et sur une base neuve :

- construction des deux images, et les 36 tests sous Linux ;
- installation complète en HTTPS (avec un certificat local), secrets fabriqués avec les commandes de l'étape 6 ;
- création du compte de l'enseignante (e-mail écrit dans un fichier, pas envoyé) ;
- sauvegarde, essai de restauration, puis restauration complète de la base et des fichiers ;
- version qui plante au démarrage : l'ancienne est revenue en 14 secondes ;
- mise à jour normale : moins d'une seconde de coupure ;
- redémarrage du serveur : le site est revenu seul en 17 secondes ;
- mémoire au repos : environ 190 Mo en tout, sur les 4 Go du serveur.

**Pas encore essayé**, car il faut un vrai serveur ou de vrais comptes : l'achat et le DNS, le certificat public, les commandes des étapes 4 et 5, le bouton « Deploy » de GitHub, l'envoi par Gmail et l'envoi des sauvegardes vers Backblaze.
