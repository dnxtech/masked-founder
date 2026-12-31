# Submission pack (nothing here has been posted or submitted)

HackQuest, BNB Privacy Hackathon. Closes **2027-01-15 23:59 UTC**. Every entry needs a codebase, an app website, an X
post and a video pitch.

## Your steps, all free

1. **Decide what goes public.** This repository includes working notes: `docs/idea-forge/`, `docs/resources/` (research
   on the hackathon and other tracks), `docs/superpowers/` and `docs/gates/`. None holds a key. Remove any you would
   rather not publish; `git rm` leaves them in the history, so for a clean history publish a fresh copy instead.
2. **Publish the code.** Create an empty public GitHub repository, then:

   ```bash
   git remote add origin REPOSITORY_URL
   ```

   ```bash
   git push -u origin main
   ```

3. **Host the page.** In the repository: Settings, Pages, Source, **GitHub Actions**. Then run the `pages` workflow from
   the Actions tab (the first push ran before Pages was on). The workflow has not been tried: there is no repository yet.
4. **Optional, about 0.02 test BNB:** the [public testnet proof](live-proof-plan.md). Do it before you post, since it
   changes what the page shows. The video stays a simulation either way.
5. **Upload the video** (`web/public/video.mp4`, 2 min 52 s, captions, no sound) to YouTube or similar. Record a voice
   over first if you want one; the captions work as the script.
6. **Post on X**, then **submit on HackQuest** with the four links.

## Links to fill in

| Field | Value |
|---|---|
| Codebase | TBD |
| App website | TBD |
| Video | TBD |
| X post | TBD |

## X post

<!-- post -->
Launching your next token? A new wallet looks like a rug. Your old one exposes your history.

Masked Founder: prove in zero knowledge you launched before, not which token, then open a Flap Pool Launch from a fresh wallet.

Testnet prototype (simulation).
<!-- /post -->

Add the video or website link, and the hosts' handles if you want them.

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

**Status and limits:** A simulation on a local fork of BSC testnet; nothing has been sent to a public chain. A launch
needs 2.6 tBNB and has only run on the fork. The demo's eight founders are our own test wallets. Unaudited. Flap's
mainnet Portal rejects a factory it has not enabled.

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

- Whether to enter the Flap track twice: another project in this group also claims it, and the rules read do not say.
- The founder secret comes from a signature by the old wallet. A passphrase instead would survive a stolen key, at the
  cost of something else to lose.
