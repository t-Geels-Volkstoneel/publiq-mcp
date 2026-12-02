#!/usr/bin/env bash
# Downloads publiq's official UiTdatabank OpenAPI spec and JSON schemas at a pinned commit,
# for the contract tests (npm run test:contract). Bump APIDOCS_COMMIT to check a newer spec.
set -euo pipefail

APIDOCS_COMMIT="c966bacee234af8689f1b01fc7b5e30e5a7ade9a"
TARGET="node_modules/.cache/publiq-apidocs"

if [ -f "$TARGET/.commit" ] && [ "$(cat "$TARGET/.commit")" = "$APIDOCS_COMMIT" ]; then
  exit 0
fi

rm -rf "$TARGET"
git clone --quiet --filter=blob:none --no-checkout https://github.com/cultuurnet/apidocs.git "$TARGET"
git -C "$TARGET" sparse-checkout set projects/uitdatabank/models projects/uitdatabank/reference
git -C "$TARGET" checkout --quiet "$APIDOCS_COMMIT"
echo "$APIDOCS_COMMIT" > "$TARGET/.commit"
