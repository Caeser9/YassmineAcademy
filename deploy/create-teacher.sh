#!/usr/bin/env bash
# Creates the teacher's account and sends the verification email. The password is never stored or shown.
# With --replace, gives the existing account to a new address and keeps the classes, services and payments.
set -euo pipefail
cd "$(dirname "$0")"
TAG="$(cat .release)"; export TAG
TEACHER_REPLACE=no
if [[ "${1:-}" == --replace ]]; then
  echo "The current teacher address and password will stop working. Classes, services and payments stay."
  read -r -p "Type REPLACE to continue: " answer
  [[ "$answer" == REPLACE ]] || { echo "Nothing was changed."; exit 1; }
  TEACHER_REPLACE=yes
fi
export TEACHER_REPLACE
read -r -p "First name: " TEACHER_FIRST_NAME
read -r -p "Last name: " TEACHER_LAST_NAME
read -r -p "Email: " TEACHER_EMAIL
read -r -s -p "Password (12 characters at least, new): " TEACHER_INITIAL_PASSWORD; echo
export TEACHER_FIRST_NAME TEACHER_LAST_NAME TEACHER_EMAIL TEACHER_INITIAL_PASSWORD
docker compose run --rm --no-deps -e TEACHER_REPLACE -e TEACHER_FIRST_NAME -e TEACHER_LAST_NAME -e TEACHER_EMAIL -e TEACHER_INITIAL_PASSWORD api node dist/teacher/activate-teacher.js
