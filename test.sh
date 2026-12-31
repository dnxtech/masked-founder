#!/bin/sh
# Every check. The last three use a local fork of BSC testnet (needs network; sends nothing). `--offline` skips them.
set -e
cd "$(dirname "$0")"
PATH="$PATH:$HOME/.foundry/bin"
forge test --no-match-contract Fork
node --test test-ts/*.test.ts
npm run build
[ "$1" = "--offline" ] && exit 0
forge test --match-contract ForkTest
node scripts/e2e.ts
node scripts/live-proof.ts
