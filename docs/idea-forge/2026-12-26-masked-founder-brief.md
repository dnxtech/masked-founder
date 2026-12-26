# Masked Founder: launch from a new wallet and still prove you've launched before

Forged 2026-12-26. Score 387.5 of 500 (buildability 4, wow 3.5, fit 4, novelty 4; mean of two blind judges).

## Problem
Dana's first token still trades. Launching the next one from a new wallet makes Dana look like any rugger; using the
old wallet hands copy-traders, old holders and critics the link to everything it does.

## Solution
A founder launches from a new wallet, proving they made one of eight earlier Flap tokens that passed a public test,
not which.

## Must-have demo features
1. **Enrol once, from the old wallet.** The creator of a qualifying Flap token joins the "proven founders" group with a
   zero-knowledge identity (Semaphore). The gate contract is the group's only admin and accepts one enrolment per
   creator address, only if the token passes the test. This step is public.
2. **Prove, raise, launch.** The founder's browser builds a membership proof and a relayer submits it, so the founder
   never funds the new wallet. A custom Flap Launcher factory refuses to open unless the proof is valid against the
   current group, the group has at least 8 active members and the record is free. Backers contribute; at the target the
   Launcher calls `launchTaxTokenV2`. The proof commits to the launch parameters and to the fresh wallet that receives
   the founder's tax share, so no claim transaction is needed.
3. **One live launch per record.** A second launch on the same record is rejected. A raise that misses its deadline
   refunds backers and frees the record. After a launch, the record is freed only once the new token passes its own
   test; until then it stays spent. Nobody votes and nobody learns who.

There are two public on-chain tests. **Old token (to enrol):** a bonding-curve token, meant for production as
"graduated to a DEX" (Flap status 4), and for the testnet demo a low reserve minimum, labelled on screen. Anyone can
later remove a member whose token no longer passes. **New token (to free the record):** older than a set period and its
pool still holds a set amount of BNB; the bonding-curve status does not apply to Pool Launch tokens.

## Target sponsor track
- **Flap: Privacy-Powered Token Launches** (lead and only track claimed, 5,000 USD).
- Four.meme is a possible second entry if the same proof gates an OpenFour launch. That is not designed or scored here.

## Judging criteria (published)
No event-wide rubric. Flap's are provisional and unweighted: Pool Launch integration, privacy design, originality and
utility, working prototype; the core launch flow must work end to end. Flap calls its submission requirements
preliminary. Every submission also needs the codebase, an app website, an X post and a video pitch.

## Why it wins
About two thirds of the 33 Flap entries read on 2026-12-26 are sealed-bid auctions or other hidden-demand raises.
This one protects a different person, the issuer, and still gives buyers something to check.

The closest entry, [404launch](https://www.hackquest.io/projects/404launch), aims to hide the creator's wallet graph;
its page names no cryptographic scheme and lists shielded creator funding as not yet built. It describes nothing that lets
a buyer judge the hidden creator. Here the edge is on originality and utility: an issuer carries a record into a raise
without saying which record.

The proof itself is not new. Group-membership proofs come from Semaphore and Sismo,
[Count the Backers](https://www.hackquest.io/projects/Count-the-Backers) uses Semaphore on a Flap launch for backer
endorsements, and [GhostPad](https://www.ghostpad.ai/) deploys tokens without linking the deployer, with no record.
What is new is using the proof as the entry condition of a launch, with a spendable record. No entry doing that was
found in a keyword pass over 481 gallery cards or in web searches; a missed one is possible.

## Demo money shot (about 15 s)
- **Before:** a backer's page shows a raise request from a wallet with no history: "Unknown founder. Raise closed."
- **Action:** the founder clicks "Prove my record".
- **After:** the card turns green, "Enrolled by the creator of one of these 8 tokens. Nobody can tell which," and the
  raise opens in a testnet transaction anyone can check.

The full video then fills the raise, launches the token, and shows a second launch on the same record being rejected.

## What stays private, and what does not
| Private | Not private |
|---|---|
| Which enrolled creator opened this raise | Who enrolled |
| Any on-chain funding link from the old wallet to the new one | Backers, their amounts, the raise total |
| | That two launches by one founder share a record (they are linkable to each other, not to a wallet) |

## Known limits
- **Small crowd.** The hiding set is only the enrolled founders, and enrolling tells the public you may one day launch
  anonymously. Enrolling shortly before a launch, or obvious inactivity of the others, narrows the guess. The demo's 8
  founders are our own test wallets.
- **A past creator, not a good one.** The proof shows knowledge of a secret enrolled by a listed creator wallet, not that
  the key is still held or that holders were treated well. Keys can be sold or lent, one person with two qualifying
  wallets gets two records, and the rule binds only this factory: anyone can launch elsewhere.
- **The tests can be bought.** Someone can spend money to make a token pass, or top up a pool just before freeing a
  record. The bar sets that price; it does not remove it.
- **The creator list is trusted.** Flap stores no creator on-chain, only in events. We publish the list of
  (creator, token) pairs as a Merkle root; anyone can rebuild it from the logs and catch a false entry, but the
  contract cannot.
- **Relayer.** It cannot change the launch (the proof commits to the parameters) but sees the founder's network
  address and can refuse to submit.

## Out of scope
Hiding backers or amounts, sealed bids, holder votes, scoring a founder's past behaviour, network anonymity, mainnet
(needs Flap's audit), Four.meme code, a general reputation system.

## Needs from the user
1. **Testnet BNB for a live raise.** One Pool Launch needs about 1.25 tBNB of seed with all supply pooled (more if a
   share is held back); the shared wallet last reported about 0.19, and faucets give about 0.3 per day. Without it, the
   launch half of the demo runs on a local fork and is labelled a simulation; the proof gate still runs live.
2. **A host for the web page and the small relayer.**
3. **A decision on entering Flap twice.** Quiet Veto already claims this track, and the rules read do not say whether
   one builder may enter two projects in it.
4. At submission: the GitHub repo, X post and video.

No API key, account approval or mainnet funds are needed.

## Feasibility notes for the architect (primitives, not design)
**Flap Pool Launch** (https://docs.flap.sh/en/flap/v2/developers/pool-launch/build-on-pool-launch,
https://github.com/flap-sh/FlapPoolLaunchVaultExample: `MintLauncher`, `MintLauncherFactory`)
- Portal `0x000042108465206185A077Edc3F3fd2b49060000` (BSC testnet and mainnet).
- `newLauncher(address launcherFactory, bytes data) payable returns (address)`; the Portal calls the factory.
  `launchTaxTokenV2(CreateTaxTokenParams, Distribution, CreatorBuyParams) payable returns (address token, address pool)`,
  called once by the Launcher itself.
- Factory: build on `LauncherFactoryBase`; `factorySpecVersion()` = "lf-v1"; implement `_newLauncher`,
  `launcherDataSchema`, `upgradeVaultImplementation`.
- The token address ends in 7777; `msg.value == poolQuote + creatorBuyQuote`. `lockSalt` is optional; if used, the
  Launcher must call it itself.
- Creation floor: `$750 x multiplier x totalSupply / poolToken`. The example `MintLauncher` pools 50%, which doubles
  the 1.25 tBNB floor, so pool a high share.
- **Checked 2026-12-26 on a testnet fork (simulation, nothing sent):** an unapproved factory that rejects empty `data`
  opened a Launcher for a relayer address, and that Launcher ran `launchTaxTokenV2` through the live Portal with 1.3
  tBNB of seed, no distribution and one `MARKETING` fee slot; token and pool were created. On mainnet, `newLauncher`
  for an unapproved factory reverts `LauncherFactoryNotEnabled` (`eth_call`, `0xa8a3c683`).

**Track record**
- No on-chain creator getter: `LauncherRecord` holds only `launcherFactory`.
- Bonding-curve Portal (a different contract): testnet `0x5bEacaF7ABCbB3aB280e80D007FD31fcE26510e9`, mainnet
  `0xe2cE6ab80874Fa9Fa2aAE65D277Dd6B8e65C9De0`. `newTokenV6` creates a tax token; no creation fee is documented.
- Event `TokenCreated(uint256 ts, address creator, uint256 nonce, address token, string name, string symbol, string
  meta)`; 4 such events from 3 creators seen on testnet in the last ~80,000 blocks.
- `getTokenV8Safe(address)`: `status` 1 = on the curve, 4 = on a DEX; also returns `reserve`. The call answers on the
  testnet Portal.
- `eth_getLogs` is capped at 10,000 blocks on publicnode testnet and disabled on public mainnet endpoints.

**Semaphore v4** (`@semaphore-protocol/contracts`, npm latest 4.14.5; MIT)
- `createGroup(address admin, uint256 merkleTreeDuration)`, `addMember(groupId, identityCommitment)`,
  `verifyProof(groupId, proof) view`, `validateProof(groupId, proof)`.
- `validateProof` burns the nullifier for good, so a record that can be freed needs `verifyProof` plus our own
  nullifier map.
- `verifyProof` does not decide which `scope` or `message` is acceptable: the caller must check both.
- Old roots stay valid for `merkleTreeDuration` (1 hour by default). Create the group with 0 so only the current root
  passes, and keep an own count of active members (removal is assumed to leave the tree size unchanged).
- The contract must require `message` = hash of the launch parameters and payout wallet, and a fixed `scope`, so a
  copied proof can only open the founder's own launch.
- Not yet checked: deployment on chain 97, and whether the proving files are fetched from a third party at run time
  (vendor them if so).

**Day-1 checks, in order**
1. Deploy Semaphore on chain 97 and verify one browser-made proof on-chain; note the gas.
2. Create one bonding-curve token on testnet and read it back with `getTokenV8Safe`; record the gas cost.
3. Start collecting faucet tBNB.

**Deadline:** 2027-01-15 23:59 UTC.

## Assumptions
- assumed: target tracks = Flap
- assumed: team = AI agents plus the builder
- assumed: builder skill set = Solidity and TypeScript
- assumed: risk appetite = novel-wow
