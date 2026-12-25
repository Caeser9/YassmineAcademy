#!/usr/bin/env bash
# Creates the teacher's account and sends the verification email. The password is never stored or shown.
#   --add      a second account for the same space, with the same rights
#   --remove   closes the access of a second account
#   --replace  gives the main account to a new address and keeps the classes, services and payments
set -euo pipefail
cd "$(dirname "$0")"
TAG="$(cat .release)"; export TAG
confirm() { read -r -p "Type $1 to continue: " answer; [[ "$answer" == "$1" ]] || { echo "Nothing was changed."; exit 1; }; }
case "${1:-}" in
  "") TEACHER_ACTION=create ;;
  --add)
    TEACHER_ACTION=add
    echo "This second account will see and manage everything: students, classes and payments."
    confirm ADD ;;
  --remove)
    TEACHER_ACTION=remove
    echo "This closes the access of a second account. The main account cannot be removed."
    confirm REMOVE ;;
  --replace)
    TEACHER_ACTION=replace
    echo "The current teacher address and password will stop working. Classes, services and payments stay."
    confirm REPLACE ;;
  *) echo "Unknown option: $1 (--add, --remove or --replace)" >&2; exit 1 ;;
esac
export TEACHER_ACTION
if [[ "$TEACHER_ACTION" != remove ]]; then
  read -r -p "First name: " TEACHER_FIRST_NAME
  read -r -p "Last name: " TEACHER_LAST_NAME
fi
read -r -p "Email: " TEACHER_EMAIL
if [[ "$TEACHER_ACTION" != remove ]]; then
  read -r -s -p "Password (12 characters at least, new): " TEACHER_INITIAL_PASSWORD; echo
fi
export TEACHER_FIRST_NAME TEACHER_LAST_NAME TEACHER_EMAIL TEACHER_INITIAL_PASSWORD
docker compose run --rm --no-deps -e TEACHER_ACTION -e TEACHER_FIRST_NAME -e TEACHER_LAST_NAME -e TEACHER_EMAIL -e TEACHER_INITIAL_PASSWORD api node dist/teacher/activate-teacher.js
