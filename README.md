# Masked Founder

Launch a Flap token from a new wallet and still prove you have launched before, without saying which token was yours.

> **Status: a simulation.** Everything runs on a local fork of BSC testnet. Flap's contracts there are the real ones;
> the founders are our own throwaway wallets. Nothing has been sent to any chain. Unaudited, testnet only.

## The problem

A creator whose first token still trades has two bad options for the next one. A new wallet looks like any rugger. The
old wallet hands copy-traders, old holders and critics the link to everything it does.

## What this does

1. **Enrol, in public, once.** The creator of a Flap token that passes a test joins the "proven founders" group.
2. **Prove, in private.** The browser builds a zero-knowledge proof of membership
   ([Semaphore v4](https://semaphore.pse.dev)). A relayer submits it, so the new wallet needs no gas and no funding
   transaction.
3. **Raise and launch.** A Flap Pool Launch opens only if the proof verifies. When the target is met it launches, and
   the trading tax goes to the new wallet the proof named.
4. **One live launch per record.** A second raise by the same founder is rejected until the first one misses its target,
   or has lasted a set period with BNB still in its pool. Nobody votes.

## Try it

Needs Node 26, [Foundry](https://getfoundry.sh) 1.11 and network access to a public BSC testnet RPC.

```bash
npm ci
forge soldeer install
npm run demo          # http://localhost:5317
```

The demo forks testnet, creates nine tokens, enrols eight founders, and serves the page. Press **Prove my record**, then
try to open a second raise, then back the first one until it launches. Ctrl-C stops everything.

```bash
./test.sh             # everything below; --offline skips the parts that need the fork
```

## What is shown, and on what

| Claim | Checked by | Flap | ZK verifier |
|---|---|---|---|
| Rules: enrol, remove, open, raise, refund, claim, free | `test/Founder.t.sol` (24) | mocks | mock |
| Works on Flap's Portals: enrol from curve tokens, open, launch a pool | `test/Fork.t.sol` | real, forked | mock |
| Full path with real proofs; old and new wallet never linked | `scripts/e2e.ts` | real, forked | real |
| The page, in a browser | driven by hand on `npm run demo` | real, forked | real |
| Anything on a public chain | **not done** | | |

## Privacy

**Private:** which enrolled founder opened a raise, and any on-chain funding link between the old and new wallets.

**Public:** who enrolled, the founder list, the new wallet, the tax it receives, every backer and amount.

**What weakens it, and you should know before relying on it:**

- **The crowd is only the enrolled founders.** Eight is the minimum. A raise records its crowd when it opens.
- **A crowd can be faked.** Someone who enrols seven wallets of their own knows the eighth founder. The old-token test
  only puts a price on this.
- **Two raises by one founder are linked to each other** (same record id). Their founder is in the overlap of both
  crowds, which is smaller if anyone left in between.
- **Timing.** Enrol long before you launch; enrolling and then launching points at you.
- **Moving the tax back** from the new wallet to an old one undoes everything.
- **The relayer and the RPC see your network address.** This project does nothing about that.
- **The page holds your secret.** The founder secret comes from a wallet signature over a fixed message. Any site that
  gets that signature can launch as you, and whoever serves the page must be trusted.

## What it does not prove

That the founder is honest. It shows they know a secret enrolled by the creator of one listed token. A key can be sold
or lent; one person with two wallets has two records; other launch factories are not bound by the record.

## Trust

- **The founder list.** Flap records a token's creator only in events, so one publisher posts a Merkle root of
  (creator, token) pairs. Anyone can rebuild it: `node scripts/list.ts --from <block> --to <block>`. A dishonest
  publisher could add fake pairs.
- **The token test** reads Flap's Portal. It passes a token listed on a DEX, or one on the bonding curve with a minimum
  reserve. The demo's minimum is deliberately tiny (0.0005 tBNB); it can be set so only DEX-listed tokens pass.
- **The "pool still holds BNB" test** reads a balance, which can be topped up just before the call. It sets a price on
  freeing a record; it does not prove the token did well.
- **Griefing.** A new enrolment changes the group, so a proof made just before it must be rebuilt. Someone watching the
  pending transaction could lock the token salt first, at 0.005 tBNB a try; retry with a new salt.

## Costs

| | tBNB |
|---|---|
| A raise that can launch | at least **2.5** (Flap's $1,500 floor at testnet's $600, with half the supply for backers) |
| Smallest public proof: deploy, 8 founders enrol, one raise opens, no launch | about **0.018** spent, about 0.03 in the wallet |

The second is `scripts/live-proof.ts`. It is a dry run unless given `--send` and a key:

```bash
node scripts/live-proof.ts
```

Gas, measured on the fork: proof check about 258k, opening a raise about 2.4M, launching about 4.5M.

Mainnet is not possible today: Flap's mainnet Portal rejects a launcher factory it has not enabled.

## Layout

| Path | What |
|---|---|
| `contracts/Founder*.sol` | Registry, factory, launcher |
| `contracts/flap/` | Flap's launcher base files, unchanged ([source](contracts/flap/README.md)) |
| `lib/` | Proof, list and salt code shared by page and scripts |
| `scripts/` | Demo, relayer, end-to-end run, list rebuild, live proof |
| `web/` | The page; proving files from `@zk-kit/semaphore-artifacts` 4.13.0 are vendored so it loads nothing remote |
| `docs/` | Brief, design, plan |

MIT licensed.
