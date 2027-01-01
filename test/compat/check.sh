#!/usr/bin/env bash
# Typechecks the built package the way a user would, with a given `ai` and `zod` version.
# Usage: npm run build && test/compat/check.sh <ai version> <zod version>
set -euo pipefail

ai="${1:?ai version}"
zod="${2:?zod version}"
root="$(cd "$(dirname "$0")/../.." && pwd)"
dir="$(mktemp -d)"

npm pack "$root" --ignore-scripts --silent --pack-destination "$dir" >/dev/null
cp "$root/test/compat/consumer.ts" "$dir/"
cd "$dir"
echo '{"private":true,"type":"module"}' >package.json
npm install --silent --no-audit --no-fund --ignore-scripts ./geekflare-ai-sdk-*.tgz "ai@$ai" "zod@$zod" typescript@5.9 @types/node@22
npx tsc --noEmit --strict --skipLibCheck --module nodenext --target es2022 consumer.ts
echo "Types OK with ai@$ai and zod@$zod"
