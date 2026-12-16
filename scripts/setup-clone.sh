#!/bin/sh
# One-time setup of a clone of this repository, for example on a new Mac (docs/process.md § 10, runbook › New Mac):
#   sh scripts/setup-clone.sh
# - turns on the git hooks (.githooks/);
# - commits use the GitHub no-reply email of the account that owns origin;
# - pushing uses that account's token from gh (nothing is stored in a file), whichever gh account is active.
set -eu
cd "$(dirname "$0")/.."
command -v gh >/dev/null || { echo "Install the GitHub CLI first: brew install gh" >&2; exit 1; }
url=$(git config --get remote.origin.url || true)
owner=$(printf '%s\n' "$url" | sed -nE 's#^(https://github\.com/|git@github\.com:)([^/]+)/.*#\2#p')
[ -n "$owner" ] || { echo "origin is not a GitHub URL: $url" >&2; exit 1; }
gh auth token --user "$owner" >/dev/null 2>&1 || { echo "Sign in first: gh auth login (as $owner)" >&2; exit 1; }

git config core.hooksPath .githooks
id=$(GH_TOKEN=$(gh auth token --user "$owner") gh api "users/$owner" --jq .id)
git config user.email "$id+$owner@users.noreply.github.com"
git config --get user.name >/dev/null || echo "Also set your name: git config user.name \"Your Name\""
git config --unset-all credential.https://github.com.helper 2>/dev/null || true
git config --add credential.https://github.com.helper ''
git config --add credential.https://github.com.helper \
  "!f() { test \"\$1\" = get || exit 0; echo username=$owner; echo \"password=\$(gh auth token --user $owner)\"; }; f"
echo "Clone set up for $owner: hooks on, no-reply email, credential helper. Next: npm ci"
