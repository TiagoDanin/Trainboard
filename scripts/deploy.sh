#!/usr/bin/env bash
# Builds the app and sends it to a Sprite. Usage: scripts/deploy.sh ORG SPRITE [--discard-changes]
# The coach can change the app on the Sprite. A deploy would erase that, so it stops unless you pass --discard-changes.
set -euo pipefail
ORG=${1:?usage: scripts/deploy.sh ORG SPRITE [--discard-changes]}
SPRITE=${2:?usage: scripts/deploy.sh ORG SPRITE [--discard-changes]}
export MSYS_NO_PATHCONV=1 # Git Bash would rewrite the paths of the Sprite
cd "$(dirname "$0")/.."
on() { fly sprites exec -o "$ORG" -s "$SPRITE" -- bash -lc "$1"; }

if [ "${3:-}" != "--discard-changes" ] && [ -n "$(on 'ls ~/data/evolve/versions 2>/dev/null || true')" ]; then
  echo "The coach changed the app on this Sprite. Copy ~/app/server and ~/app/web back first, or pass --discard-changes." >&2
  exit 1
fi

# The yarn launcher on Windows needs the path rewriting back.
env -u MSYS_NO_PATHCONV yarn build
env -u MSYS_NO_PATHCONV yarn test
tar -czf trainboard.tgz package.json yarn.lock tsconfig.json vite.config.ts README.md server web dist
trap 'rm -f trainboard.tgz' EXIT
fly sprites file push -o "$ORG" -s "$SPRITE" trainboard.tgz /tmp/trainboard.tgz
# Old versions go too: an undo after a deploy would bring back code from before it.
on 'set -e; mkdir -p ~/app; cd ~/app; rm -rf ~/data/evolve server web dist; tar -xzf /tmp/trainboard.tgz; sudo rm -f /tmp/trainboard.tgz; npx -y yarn@1.22.22 install --frozen-lockfile'
fly sprites services restart -o "$ORG" -s "$SPRITE" http
