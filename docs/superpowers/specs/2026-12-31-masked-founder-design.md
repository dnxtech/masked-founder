# Masked Founder: design

Source: [the brief](../../idea-forge/2026-12-26-masked-founder-brief.md). Built 2026-12-31 without a human review
step (the run's instruction), so each choice below names where it came from.

## Goal

A founder opens a Flap Pool Launch raise from an address with no history and proves, in zero knowledge, that they are
one of at least 8 enrolled creators of earlier Flap tokens.

**Constraints:** BSC testnet (97), shown on a local fork labelled as a simulation. No funded transaction, no key from
the shared wallet, no paid service. Deadline 2027-01-15 23:59 UTC.

## Checked before design (2026-12-31, on a testnet fork)

- A Semaphore proof made in Node (depth 16, 0.4 s) passes `verifyProof` on freshly deployed contracts; a changed
  message fails. Verify: 258k gas. Deploying verifier, library and Semaphore: 9.2M gas.
- `newTokenV6` on the live bonding-curve Portal creates a token (3.9M gas); `getTokenV8Safe` returns the 18-field
  layout in `contracts/interfaces/IFlapCurve.sol`.
- `SALT_LOCK_FEE` on testnet is 0.005 tBNB, and `Portal.newLauncher` forwards it to the factory.
- With this design's parameters a 2.5 tBNB raise launches and a 2.4 tBNB raise reverts (`0xa32ef056`, $1,440
  against a $1,500 floor).

## Parts

| Part | Does |
|---|---|
| `FounderRegistry` | Enrolment, the Semaphore group, the record (nullifier) each launch holds |
| `FounderLauncherFactory` | Flap "lf-v1" factory: opens a Launcher only for a valid, unused proof |
| `FounderLauncher` | One raise: contribute, launch at target, claim, refund, free the record |
| `scripts/list.ts` | Rebuilds the (creator, token) list from `TokenCreated` events and its Merkle root |
| `scripts/relayer.ts` | Local HTTP server that submits `newLauncher`, so the founder's new address needs no gas |
| `web/` | One page: raise card, enrol, prove, contribute |

## Rules

**Enrol** `enrol(token, listProof, own)`: the caller is the creator in a listed (creator, token) pair, the token passes
the test, and the caller is not already enrolled. `own` is a Semaphore proof of membership of the one-member group
whose root is the new commitment, with the caller's address as message and its own scope, so a copied commitment is
useless to anyone else. A creator address keeps its first commitment for good: removing itself and enrolling again never
buys a second record. The registry is the Semaphore group's only admin; old roots are rejected at once
(`merkleTreeDuration = 0`).

**Old-token test:** listed on a DEX (status 4), or still on the curve with `reserve >= minReserve`. `minReserve` is set
at deploy: the largest number for "graduated only", a small number for the demo.

**Remove** `remove(commitment, siblings)`: anyone, only when that member's token no longer passes.

**Open** `Portal.newLauncher{value: saltLockFee}(factory, abi.encode(config, proof))`. Reverts unless: at least 8
active members; `scope` is ours; `message` equals the hash of chain id, factory and `config`; that message was never
used; `config.openBy` is not past; the record is free; the proof verifies against the current root; the target is at
least `minTarget`.

**Raise:** lasts 10 minutes to 30 days. 1,000,000 supply, half to the pool and half to backers pro rata, as Flap's `MintLauncher`. 3% buy and 5%
sell tax for 30 days, all to `config.payout` through the `MARKETING` slot.

**Free the record:** by the Launcher only. After the deadline with no launch, anyone can close it (backers refund).
After a launch, anyone can free it once `probation` has passed and the pool holds at least `minPoolBnb` WBNB.

## Decisions taken here

| Question | Answer | Source |
|---|---|---|
| Group proofs or ring signatures | Semaphore v4: audited contracts, ready verifier | brief |
| Pool share | 50%. Brief said "pool a high share", but below 50% for backers they start at a loss | derived; **open** |
| Seed floor this implies | 2.5 tBNB, not 1.25: Flap requires $1,500 and testnet prices BNB at $600 | measured on a fork |
| Upgradeable Launchers | No; `upgradeVaultImplementation` reverts | Flap base allows it |
| Who publishes the list | One publisher address; anyone can rebuild and compare | brief |
| Founder identity secret | Derived from a signature by the creator wallet, so nothing to back up. Cost: whoever later holds that key can find the founder's raises | derived; **open** |
| Demo parameters | `minReserve` 0.0005 tBNB, probation 1 hour, `minPoolBnb` 1 tBNB | derived; **open** |
| Members array on-chain | Yes, so the page needs no log indexer | derived |

## What it does not hide or prove

As the brief's "Known limits" and the README's "Privacy", plus: the founder's payout address receives the tax in public, so moving that money back
to an old wallet undoes the privacy; and the proof page runs in the founder's browser, so whoever serves the page must
be trusted.

## Out of scope

Hiding backers or amounts, mainnet, Four.meme, an audit, network anonymity.
