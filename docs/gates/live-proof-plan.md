# Small live proof on BSC testnet: runbook

Written 2026-12-31. **Not run.** You send the transactions; nothing here needs real money.

## What it puts on the public chain

The contracts, 8 demo founder tokens, 8 enrolments, and one raise opened by a zero-knowledge proof. It stops there.

| Shows | Does not show |
|---|---|
| The proof verifies on BSC testnet, and Flap's Portal opens the raise | A launch or a pool (that needs 2.6 tBNB) |
| The raise transaction names no enrolled founder | Privacy among real strangers: the 8 founders are ours |

Anyone can see that one wallet funded all 8 founders and also sent the raise (it is the relayer here). Say so wherever
the links are shown. Which founder opened the raise is picked at random and neither printed nor saved.

## Cost (dry run of 2026-12-31, gas at 0.1 gwei)

| | tBNB |
|---|---|
| Must be in the wallet before it starts | 0.0203 |
| Actually leaves the wallet | about 0.0195 |
| Suggested, to cover one failed run | **0.05** |

## Steps

**1. Make a wallet used only for this** (do not reuse one that holds anything else):

```bash
~/.foundry/bin/cast wallet new
```

**2. Fund it with 0.05 tBNB.** Free routes, per [BNB Chain's faucet page](https://docs.bnbchain.org/bnb-smart-chain/developers/faucet/),
read 2026-12-31; both limit a user to 0.3 tBNB a day:

- A Discord support ticket, or the Telegram bot `@bnbchain_official_bot`, with the address. No mainnet balance is listed.
- The [web faucet](https://www.bnbchain.org/en/testnet-faucet), which asks for 0.002 BNB on mainnet.

Or send it from a testnet wallet you already have.

**3. Dry run again**, from this folder. It sends nothing and prints the current figures:

```bash
node scripts/live-proof.ts
```

**4. Give the script the key without it landing in your shell history.** Run this, paste the key, press Return:

```bash
read -rs DEPLOYER_KEY && export DEPLOYER_KEY
```

**5. Send.** A few minutes. If the wallet holds too little it stops before the first transaction.

```bash
node scripts/live-proof.ts --send
```

**6. Forget the key:**

```bash
unset DEPLOYER_KEY
```

## Check it worked (reads only)

- `docs/gates/live-proof.json` exists, with `"onPublicChain": true` and an explorer link to the raise.
- `web/public/config.json` exists. With it, the page shows the raise from the public chain, read-only (no relayer).
- Rebuild the founder list with the block range in that file; the root must equal the one in the file:

```bash
node scripts/list.ts --from FROM_BLOCK --to TO_BLOCK
```

- On the explorer, the raise transaction succeeded and contains none of the 8 founder or token addresses.

## If it fails halfway

There is no resume. What was already sent is spent; running again starts over with new contracts. Keep the
`.env.live-proof-*` file the run wrote (gitignored): it holds the demo founders' keys and their unused test BNB. Send
me the error text, not the key.

## Afterwards

1. Commit `docs/gates/live-proof.json` and `web/public/config.json` and push. Then run `./scripts/publish-site.sh` so the
   hosted page shows the raise.
2. In the README, change "Anything on a public chain: **not done**" to what was done, and keep "no launch".
3. Fill the testnet line in the [submission draft](submission-draft.md).

The raise stays open for 30 days, so it is still open while entries are judged. A stranger could back it in full with 2.6 tBNB, which would launch it; nothing of ours
is at risk if they do.

**Timing:** the deadline is 2027-01-15 23:59 UTC. Fund the wallet by 2027-01-12 to leave room for a retry.
