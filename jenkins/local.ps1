# Tries the project in Jenkins on this computer, without GitHub and without a server:
#   powershell -ExecutionPolicy Bypass -File jenkins\local.ps1
# Run it again after a change: Jenkins takes the new version within 2 minutes.
# The files are read as they are, committed or not. The Git history of the project is not touched.
#   powershell -ExecutionPolicy Bypass -File jenkins\local.ps1 -Stop
param([switch]$Stop)
Set-Location (Split-Path $PSScriptRoot -Parent)
$compose = @('compose', '-f', 'jenkins/compose.yml', '-f', 'jenkins/compose.local.yml')

function Assert-Success($message) { if ($LASTEXITCODE -ne 0) { Write-Host $message -ForegroundColor Red; exit 1 } }

if ($Stop) { docker @compose stop; exit $LASTEXITCODE }

docker info --format '{{.ServerVersion}}' | Out-Null
Assert-Success 'Docker Desktop ne repond pas. Demarre-le, puis recommence.'

if (-not (Test-Path 'jenkins/.env')) {
  $bytes = New-Object byte[] 16
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  $password = -join ($bytes | ForEach-Object { $_.ToString('x2') })
  $lines = (Get-Content 'jenkins/.env.example') -replace '^JENKINS_ADMIN_PASSWORD=.*', "JENKINS_ADMIN_PASSWORD=$password"
  [IO.File]::WriteAllText("$PWD\jenkins\.env", ($lines -join "`n") + "`n")
}

# A separate history, only for Jenkins (jenkins/local.git, ignored by the real one).
$git = @('--git-dir=jenkins/local.git', '--work-tree=.', '-c', 'user.name=local', '-c', 'user.email=local@localhost', '-c', 'core.safecrlf=false')
if (-not (Test-Path 'jenkins/local.git')) { git init --quiet --bare --initial-branch=main jenkins/local.git; Assert-Success 'Git a echoue.' }
git @git add --all
Assert-Success 'Git a echoue.'
git @git diff --cached --quiet
if ($LASTEXITCODE -ne 0) {
  git @git commit --quiet -m "Essai local du $(Get-Date -Format 'dd/MM/yyyy HH:mm')"
  Assert-Success 'Git a echoue.'
  Write-Host 'Nouvelle version donnee a Jenkins.'
} else { Write-Host 'Rien de nouveau depuis le dernier essai.' }

docker @compose up -d --build
Assert-Success 'Jenkins n''a pas demarre.'

Write-Host 'Jenkins demarre...'
foreach ($i in 1..90) {
  try { Invoke-WebRequest 'http://localhost:8080/login' -UseBasicParsing -TimeoutSec 3 | Out-Null; break } catch { Start-Sleep 1 }
}
Write-Host ''
Write-Host 'Ouvre http://localhost:8080/job/yassmine/' -ForegroundColor Green
Write-Host 'Utilisateur : admin. Mot de passe : la ligne JENKINS_ADMIN_PASSWORD de jenkins\.env'
