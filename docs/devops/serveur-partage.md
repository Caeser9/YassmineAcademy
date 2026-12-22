# Installer YassmineAcademy sur un serveur qui héberge déjà d'autres sites

Ce guide remplace les étapes 6 à 11 du [tutoriel](tutoriel.md). nginx garde l'entrée du serveur, et YassmineAcademy tourne à part, dans Docker.

```
sites des clients ──> nginx ──> leurs applications (inchangées)
YassmineAcademy   ──> nginx ──> 127.0.0.1:3080 ──> Docker (site, API, base)
```

**💻** = PowerShell sur ton ordinateur, dans le dossier du projet. **🖥️** = sur le serveur, en `root`.
Remplace `IP_DU_SERVEUR` et `DOMAINE` partout.

> **À ne jamais faire sur ce serveur** : `ufw enable`, `PermitRootLogin no`, `apt full-upgrade`, `reboot`, `docker system prune`, `docker image prune -a`. Ces commandes, présentes dans le tutoriel, peuvent couper ou abîmer les sites des clients.

## 1. L'adresse

- **Essai, gratuit** : l'IP avec des tirets, puis `.sslip.io`. Pour `203.0.113.7` : `203-0-113-7.sslip.io`. Rien à configurer.
- **Vrai lancement** : un domaine à toi, avec deux lignes DNS `A` (vide et `www`) vers l'IP du serveur.

✅ 💻 La réponse est l'IP du serveur :

```powershell
nslookup DOMAINE 1.1.1.1
```

## 2. Sauvegarder et vérifier

🖥️ Fais d'abord un instantané (*snapshot*) du serveur chez l'hébergeur, puis :

```bash
cp -a /etc/nginx /root/nginx-avant-yassmine
nginx -t
nginx -T 2>/dev/null | grep -E "include .*(sites-enabled|conf.d)"
ss -tln | grep -E ':(3001|3080|3443|5000) '
df -h /; free -h
docker --version; certbot --version
```

✅ `nginx -t` dit « successful », une ligne contient `sites-enabled`, la commande `ss` n'affiche rien, et il reste au moins 15 Go de disque et 2 Go de mémoire. Sinon, arrête-toi là et demande.

## 3. Docker et l'utilisateur `deploy`

🖥️ Docker, **seulement si `docker --version` ne répond pas** :

```bash
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo $VERSION_CODENAME) stable" > /etc/apt/sources.list.d/docker.list
apt update && apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
```

🖥️ L'utilisateur qui installe les versions :

```bash
adduser --disabled-password --gecos "" deploy
usermod -aG docker deploy
install -d -m 700 -o deploy -g deploy /home/deploy/.ssh /opt/yassmine
```

💻 Donne-lui ta clé, et seulement la tienne :

```powershell
Get-Content "$HOME\.ssh\yassmine.pub" | ssh -i "$HOME\.ssh\yassmine" root@IP_DU_SERVEUR "tr -d '\r' >> /home/deploy/.ssh/authorized_keys && chown deploy:deploy /home/deploy/.ssh/authorized_keys && chmod 600 /home/deploy/.ssh/authorized_keys"
```

✅ 💻 Tu lis « Hello from Docker! », et les sites des clients s'ouvrent toujours :

```powershell
ssh -i "$HOME\.ssh\yassmine" deploy@IP_DU_SERVEUR "docker run --rm hello-world"
```

## 4. Les réglages secrets

Suis l'**étape 9 du tutoriel**, avec une différence : dans `nano`, enlève le `#` devant ces quatre lignes.

```
HTTP_PORT=127.0.0.1:3080
HTTPS_PORT=127.0.0.1:3443
CADDY_SCHEME=http://
TRUSTED_PROXY=private_ranges
```

✅ 🖥️ La première commande affiche les quatre lignes, la deuxième n'affiche rien :

```bash
grep -E '^(HTTP_PORT|HTTPS_PORT|CADDY_SCHEME|TRUSTED_PROXY)=' /opt/yassmine/.env
grep -E '^[A-Z_]+=$' /opt/yassmine/.env
```

## 5. Ajouter le site dans nginx

💻

```powershell
scp -i "$HOME\.ssh\yassmine" deploy/nginx-site.conf root@IP_DU_SERVEUR:/etc/nginx/sites-available/yassmine
```

🖥️ `nginx -t` protège les autres sites : s'il échoue, nginx n'est pas rechargé.

```bash
sed -i 's/__DOMAIN__/DOMAINE/g' /etc/nginx/sites-available/yassmine
ln -s /etc/nginx/sites-available/yassmine /etc/nginx/sites-enabled/yassmine
nginx -t && systemctl reload nginx
```

🖥️ Le certificat HTTPS. Si `certbot` manque : `apt install -y certbot python3-certbot-nginx`.

```bash
certbot --nginx --redirect -d DOMAINE -d www.DOMAINE
```

✅ `https://DOMAINE` affiche « 502 Bad Gateway » avec un cadenas : c'est normal, le site n'est pas encore installé. Les sites des clients s'ouvrent toujours.

**Annuler cette étape** : `rm /etc/nginx/sites-enabled/yassmine && nginx -t && systemctl reload nginx`

## 6. Installer

1. Suis l'**étape 10 du tutoriel** (relier Jenkins), avec `DOMAIN=DOMAINE` et `DEPLOY=ask`.
2. Suis l'**étape 11** : **Build Now**, puis **Installer**.
3. Suis l'**étape 12** pour le compte de l'enseignante, puis les étapes 13 à 15.

✅ `https://DOMAINE` affiche l'accueil et les services, et tous les sites des clients s'ouvrent.

## Passer de l'adresse d'essai au vrai domaine

1. Crée les deux lignes DNS et attends que `nslookup` réponde.
2. 🖥️ Change `DOMAIN` dans `/opt/yassmine/.env`, supprime `/etc/nginx/sites-available/yassmine`, puis refais l'étape 5 avec le vrai domaine, sans la ligne `ln -s`.
3. 💻 Change `DOMAIN` dans `jenkins/.env`, relance `docker compose -f jenkins/compose.yml up -d`, puis **Build Now** et **Installer**.

Les données restent en place.

## Les risques qui restent

- Si le site d'un client est piraté jusqu'à l'accès `root`, les données des élèves sont lisibles. Toute personne qui a l'accès `root` peut aussi les lire.
- Un site de client qui consomme tout le processeur ou la mémoire ralentit YassmineAcademy, et inversement.
- L'utilisateur `deploy` a presque tous les droits, à cause de Docker : protège sa clé et celle de Jenkins.
- Les sauvegardes hors du serveur (étape 13) sont obligatoires avant d'inviter une vraie famille.

## Ce qui a été vérifié

Essayé le 22 décembre 2026 dans un serveur simulé, avec un faux site client dans le même nginx : installation, HTTPS avec un certificat de test, redirections, API et base, envoi d'un fichier de 15 Mo, adresse réelle du visiteur, site client et images des autres projets intacts.

**Pas encore essayé** : le vrai serveur, le certificat public par certbot et l'adresse sslip.io.
