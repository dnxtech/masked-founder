# Submission draft (not submitted)

For HackQuest, BNB Privacy Hackathon. Deadline 2027-01-15 23:59 UTC. Nothing here has been posted.

**Name:** Masked Founder

**Track:** Flap.

**One line:** Launch from a new wallet and still prove you have launched before.

**Description:**
A token creator's next launch is either anonymous, and looks like a rug, or signed by their old wallet, which links
everything they do. Masked Founder lets the creator of an earlier Flap token enrol once, then open a Flap Pool Launch
raise from a fresh wallet with a zero-knowledge proof that they are one of the enrolled founders, not which one. A
relayer submits the proof, so no transaction links the two wallets. The trading tax goes to the fresh wallet. One live
launch per founder record, enforced by the contract.

**What works today:** contracts, proof in the browser, relayer and page, on a local fork of BSC testnet against Flap's
deployed contracts. Label every screenshot and video as a simulation.

**Built with:** Flap Pool Launch and bonding curve, Semaphore v4, Solidity, Foundry, viem, React.

**Still needed, all free:**

- [ ] Public repository (TBD-post-build: URL)
- [ ] Demo video (TBD-post-build: URL)
- [ ] X post if the track asks for one (TBD-post-build: URL)
- [ ] Testnet proof: follow [the runbook](live-proof-plan.md), 0.05 tBNB (TBD-post-build: addresses and tx)
- [ ] Decision: whether to enter Flap twice (another project in this group also claims the Flap track)

**Demo script (about 2 minutes, on `npm run demo`):**

1. The card: "Unknown founder. Raise closed." Eight past tokens listed.
2. Left side: old wallet, a fresh new wallet, **Prove my record**.
3. The card turns green: "Enrolled by the creator of one of these 8 tokens. Nobody can tell which."
4. Press again: rejected, `RecordInUse`.
5. Back the raise twice: it launches on Flap; claim.
6. Say what is public and what is not (README, "Privacy"). Say it is a fork and the founders are test wallets.
