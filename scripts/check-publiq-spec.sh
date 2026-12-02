#!/usr/bin/env bash
# Checks whether publiq's UiTdatabank OpenAPI spec or JSON schemas changed since the commit the
# contract tests pin (APIDOCS_COMMIT in scripts/fetch-publiq-schemas.sh).
#
# Prints nothing and exits 0 when nothing changed. Otherwise prints a Markdown report (for a
# GitHub issue) and exits 0 too; the caller decides what to do with it. Exits non-zero on errors.
# Used by .github/workflows/publiq-spec-check.yml.
set -euo pipefail

REPO_URL="https://github.com/cultuurnet/apidocs"
SPEC_PATHS=(projects/uitdatabank/models projects/uitdatabank/reference)

PINNED=$(sed -n 's/^APIDOCS_COMMIT="\([0-9a-f]\{40\}\)"$/\1/p' scripts/fetch-publiq-schemas.sh)
if [ -z "$PINNED" ]; then
  echo "Could not read APIDOCS_COMMIT from scripts/fetch-publiq-schemas.sh" >&2
  exit 1
fi

WORKDIR=$(mktemp -d)
trap 'rm -rf "$WORKDIR"' EXIT

# Full history without file contents: enough to diff the two commits on the spec paths.
git clone --quiet --filter=blob:none --no-checkout "$REPO_URL.git" "$WORKDIR/apidocs"
LATEST=$(git -C "$WORKDIR/apidocs" rev-parse HEAD)

CHANGES=$(git -C "$WORKDIR/apidocs" diff --stat=120 "$PINNED" "$LATEST" -- "${SPEC_PATHS[@]}")
if [ -z "$CHANGES" ]; then
  exit 0
fi

COMMITS=$(git -C "$WORKDIR/apidocs" log --format='- %h %s (%as)' "$PINNED..$LATEST" -- "${SPEC_PATHS[@]}")

cat <<EOF
publiq changed the UiTdatabank OpenAPI spec or JSON schemas since the commit our contract
tests pin.

- Pinned: [\`${PINNED:0:7}\`]($REPO_URL/commit/$PINNED)
- Latest: [\`${LATEST:0:7}\`]($REPO_URL/commit/$LATEST)
- Full comparison: $REPO_URL/compare/$PINNED...$LATEST

### Commits touching the spec

$COMMITS

### Changed files

\`\`\`text
$CHANGES
\`\`\`

### What to do

1. Read the changes and check whether they affect the Entry or Search API calls this server makes
   (\`src/uitdatabank\`) or the mock (\`src/mock\`).
2. Set \`APIDOCS_COMMIT\` in \`scripts/fetch-publiq-schemas.sh\` to \`$LATEST\`.
3. Run \`npm run test:contract\` and fix what fails, then close this issue.
EOF
