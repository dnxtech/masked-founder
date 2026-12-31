# Masked Founder: build plan

> Spec: [design](../specs/2026-12-31-masked-founder-design.md). One session builds these in order, test first where
> there is a test (the run's instruction: no subagent per task), so tasks carry files and gates, not pasted code, and
> there is no manifest. No task deploys to a real chain, uses a funded key or moves funds.

| # | Task | Files | Gate (must pass) |
|---|---|---|---|
| 1 | Registry, factory, launcher with unit tests against mock Portals and a mock verifier | `contracts/Founder*.sol`, `test/*.t.sol`, `test/mocks/*` | `forge test --no-match-contract Fork` |
| 2 | Same contracts against the live Portals on a testnet fork | `test/Fork.t.sol` | `forge test --match-contract Fork` |
| 3 | Proof building, list rebuild, deploy and demo seeding | `scripts/lib/*`, `scripts/list.ts`, `test-ts/*` | `node --test test-ts/*.test.ts` |
| 4 | Full run on a fork: 8 founders, enrol, prove, relay, raise, launch, second attempt rejected, record freed | `scripts/e2e.ts` | `node scripts/e2e.ts` |
| 5 | Relayer and web page | `scripts/relayer.ts`, `scripts/demo.ts`, `web/*` | `npm run build`, then the page driven in a browser |
| 6 | README, privacy model, submission draft, one test command | `README.md`, `docs/*`, `test.sh`, `LICENSE` | `./test.sh` |
| 7 | Independent review by one subagent; fix findings | any | `./test.sh` |

Tech: Solidity 0.8.28, Foundry 1.11.0, forge-std 1.11.0, OpenZeppelin 5.1.0, solady 0.1.26, Semaphore 4.14.5, Node 26,
viem 2, React, Vite.
