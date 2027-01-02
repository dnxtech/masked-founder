# Submission pack (the code and site are public; nothing has been posted or submitted)

HackQuest, BNB Privacy Hackathon. Closes **2027-01-15 23:59 UTC**. Every entry needs a codebase, an app website, an X
post and a video pitch.

## Your steps, all free

1. **Done 2027-01-02:** the public testnet proof ([raise transaction](https://testnet.bscscan.com/tx/0xd56144530a34b912f95db55b828a4376bf2d998b9e252cf4125a383c212a9360)). The video is still a simulation.
2. **Optional:** upload `web/public/video.mp4` (2 min 52 s, captions, no sound) to YouTube, with a voice over if you want
   one; the captions work as the script. The hosted file below already plays in a browser.
3. **Post on X.**
4. **Submit on HackQuest** with the four links, and fill in the team.

## Links

| Field | Value |
|---|---|
| Codebase | https://github.com/dnxtech/masked-founder |
| App website | https://dnxtech.github.io/masked-founder/ |
| Video | https://dnxtech.github.io/masked-founder/video.mp4 |
| X post | TBD |

## X post

<!-- post -->
Launching your next token? A new wallet looks like a rug. Your old one exposes your history.

Masked Founder: prove in zero knowledge you launched before, not which token, then open a Flap Pool Launch from a fresh wallet.

Testnet demo, our own founders.
<!-- /post -->

Add https://dnxtech.github.io/masked-founder/ (the count leaves room), and the hosts' handles if you want them.

## Form text

**Name:** Masked Founder

**Track:** Flap, Privacy-Powered Token Launches.

**One line:** Launch from a new wallet and still prove you have launched before.

**Team:** TBD.

**Target user:** the creator of an earlier Flap token who is starting another one.

**Problem:** The next launch is either anonymous, and looks like a rug, or signed by the old wallet, which shows
copy-traders, old holders and critics everything that wallet does.

**What it does:** The creator enrols once, in public. Later their browser builds a zero-knowledge proof that they are one
of the enrolled founders, and a relayer submits it. The proof opens a Flap Pool Launch raise from a fresh wallet, which
receives the trading tax. One founder record can have one live launch at a time.

**Why it matters for the ecosystem:** Backers get something to check about an anonymous issuer, and a returning founder
does not have to give up wallet privacy to show it.

**What stays private, and who can still see it:** Which enrolled founder opened a raise is not on chain. Whoever holds
the old wallet's key or signature can work it out. The relayer and RPC see the founder's network address. Who enrolled,
the new wallet, its tax and every backer are public.

**How others check the rules:** The registry and factory enforce them. The founder list is a Merkle root that anyone can
rebuild from Flap's `TokenCreated` events with `node scripts/list.ts`.

**Architecture:** `FounderRegistry` (enrolment, founder test, one live launch per record), `FounderLauncherFactory` and
`FounderLauncher` (built on Flap's `lf-v1` launcher base), Semaphore v4 for proofs, a small relayer, a React page.

**Built with:** Flap Pool Launch and bonding curve, Semaphore v4, Solidity, Foundry, viem, React.

**Tests:** 26 contract tests, one test against Flap's deployed Portals on a testnet fork, 4 relayer tests and an
end-to-end run with real proofs.

**Status and limits:** One raise opened by proof is on BSC testnet (https://testnet.bscscan.com/tx/0xd56144530a34b912f95db55b828a4376bf2d998b9e252cf4125a383c212a9360); nothing has been launched. A launch
needs 2.6 tBNB and has only run on a local fork. The eight founders are our own test wallets, funded by the wallet that
also sent the raise. Unaudited. Flap's mainnet Portal rejects a factory it has not enabled.
Contracts: registry 0x3266635b8ab10f065a0a8cc80d229ce2d77aee4f, factory 0xaf1762861e7cc68c4b356168675359b40b418bf6.

**Misuse risks:** A dishonest founder can use a clean-looking record while hiding what they did with earlier tokens; one
person with many wallets can enrol many records; a dishonest list publisher could add fake pairs, which anyone rebuilding
the list would see.

**Next milestone:** A public testnet raise through to launch, a founder secret that a stolen wallet key cannot rebuild,
and a list that does not depend on one publisher.

**Prior work and what is new:** Group-membership proofs are not new (Semaphore, Sismo). New here is using one as the
entry condition of a launch, with a record that is held while a launch is live. All project code was written during the
hackathon period. Third-party code: Flap's launcher base files (unchanged, `contracts/flap/README.md`), Semaphore,
OpenZeppelin, Solady and the Semaphore proving files.

## Open decisions

- Whether to enter the Flap track with a second project too: the rules read do not say if one builder may.
- The founder secret comes from a signature by the old wallet. A passphrase instead would survive a stolen key, at the
  cost of something else to lose.
