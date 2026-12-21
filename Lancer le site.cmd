@echo off
rem Double-click: builds the latest version of the site, starts it in Docker and opens it.
title YassmineAcademy
cd /d "%~dp0"

docker info >nul 2>&1 && goto docker_ready
echo Demarrage de Docker Desktop...
start "" "%ProgramFiles%\Docker\Docker\Docker Desktop.exe"
set /a tries=0
:wait_docker
ping -n 4 127.0.0.1 >nul
docker info >nul 2>&1 && goto docker_ready
set /a tries+=1
if %tries% lss 60 goto wait_docker
echo Docker Desktop ne repond pas. Ouvre-le, puis recommence.
goto failed

:docker_ready
rem Already ours: this is an update. Otherwise the ports must be free (4100 is the API of pnpm dev).
netstat -ano | findstr /r /c:":4100 .*LISTENING" >nul && goto busy
docker ps --format "{{.Names}}" | findstr /b /c:"yassmine-site-proxy" >nul && goto start_site
netstat -ano | findstr /r /c:":3000 .*LISTENING" >nul && goto busy

:start_site
echo Preparation du site (quelques minutes la premiere fois)...
docker compose -f local/compose.yml up -d --build --wait
if errorlevel 1 goto broken
start "" http://localhost:3000
exit /b 0

:busy
echo Le site tourne deja avec "pnpm dev". Ferme cette fenetre-la, puis recommence.
goto failed

:broken
echo Le site n'a pas demarre. Le detail est dans Docker Desktop : yassmine-site, puis api.

:failed
pause
exit /b 1
