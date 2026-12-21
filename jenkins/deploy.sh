#!/usr/bin/env bash
# Sends a version to the server and installs it. Called by the Jenkinsfile, with the SSH key in $SSH_KEY.
set -euo pipefail
tag="${1:?tag}"
: "${SERVER_HOST:?missing in jenkins/.env}" "${SSH_KEY:?}"
server="deploy@$SERVER_HOST"
socket="$(mktemp -u)"
# The identity of the server is known in advance: another machine in its place would be refused.
options=(-i "$SSH_KEY" -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile=/run/keys/known_hosts -o ConnectTimeout=20 -o ServerAliveInterval=15)
close() { ssh -S "$socket" -O exit "$server" > /dev/null 2>&1 || true; }
trap close EXIT

echo "Configuration"
tar -C deploy --exclude=.env --exclude=backup.env --exclude=smoke-test.sh -cf - . | ssh "${options[@]}" "$server" "tar -C /opt/yassmine -xf - && chmod +x /opt/yassmine/*.sh /opt/yassmine/monitoring/*.sh"
ssh "${options[@]}" "$server" "cd /opt/yassmine && ./registry.sh"

echo "Images: only the parts that changed are sent"
ssh "${options[@]}" -f -N -M -S "$socket" -o ExitOnForwardFailure=yes -L 0.0.0.0:5000:127.0.0.1:5000 "$server"
for part in api web; do
  docker tag "localhost:5000/yassmine-$part:$tag" "jenkins:5000/yassmine-$part:$tag"
  docker push --quiet "jenkins:5000/yassmine-$part:$tag"
  docker rmi "jenkins:5000/yassmine-$part:$tag" > /dev/null
done
close

echo "Installation"
ssh "${options[@]}" "$server" "cd /opt/yassmine && ./deploy.sh '$tag' && ./monitoring/start.sh"
