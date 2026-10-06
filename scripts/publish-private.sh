#!/usr/bin/env bash
set -euo pipefail

repo='nandan-varma/ponder'
cd "$(dirname "$0")/.."

if ! gh auth status >/dev/null 2>&1; then
  echo 'GitHub CLI is not authenticated in this terminal. Run: gh auth login -h github.com' >&2
  exit 1
fi

node scripts/check-release.mjs
git diff --check
git add -A

if git diff --cached --name-only | grep -Ei '(^|/)(\.env($|\.)|[^/]+\.(p8|p12|pem|key)$)' >/dev/null; then
  echo 'A possible credential file is staged. Review with: git diff --cached --name-only' >&2
  exit 1
fi

if ! git diff --cached --quiet; then
  git commit -m 'Prepare Ponder 0.0.1 release'
fi

if gh repo view "$repo" --json visibility >/dev/null 2>&1; then
  visibility=$(gh repo view "$repo" --json visibility --jq '.visibility')
  if [[ "$visibility" != 'PRIVATE' ]]; then
    echo "$repo exists but is $visibility; refusing to push." >&2
    exit 1
  fi
else
  gh repo create "$repo" --private
fi

expected_url="https://github.com/$repo.git"
if git remote get-url origin >/dev/null 2>&1; then
  actual_url=$(git remote get-url origin)
  if [[ "$actual_url" != "$expected_url" && "$actual_url" != "git@github.com:$repo.git" ]]; then
    echo "origin points to $actual_url; expected $expected_url" >&2
    exit 1
  fi
else
  git remote add origin "$expected_url"
fi

branch=$(git branch --show-current)
git push -u origin "$branch"

required=(APPLE_CERTIFICATE APPLE_CERTIFICATE_PASSWORD APPLE_API_ISSUER APPLE_API_KEY APPLE_API_KEY_P8)
secret_names=$(gh secret list --repo "$repo" --json name --jq '.[].name')
missing=()
for name in "${required[@]}"; do
  if ! grep -Fxq "$name" <<< "$secret_names"; then
    missing+=("$name")
  fi
done

echo
echo "Pushed $branch to the private repository: https://github.com/$repo"
if ((${#missing[@]})); then
  printf 'Release secrets still needed: %s\n' "${missing[*]}"
  echo 'No release tag was pushed.'
else
  echo 'All required release secret names are present.'
  echo 'Release tag has not been pushed; verify secret values and signing first.'
fi
