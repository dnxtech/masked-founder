// The smallest public proof on BSC testnet: deploy, 8 demo founders create a token and enrol, and a fresh address
// gets a raise opened by zero-knowledge proof. It stops there, so no 2.6 tBNB raise is needed.
// Runbook: docs/gates/live-proof-plan.md
//
//   node scripts/live-proof.ts                              dry run on a local fork; prints the cost. Sends nothing.
//   DEPLOYER_KEY=0x... node scripts/live-proof.ts --send    sends real testnet transactions from that key
import { randomBytes, randomInt } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import {
  createPublicClient, createWalletClient, formatEther, http, toHex, type Hex, type PublicClient,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { bscTestnet } from "viem/chains";
import { POOL_PORTAL, POOL_TAX_TOKEN_IMPL, mineSalt } from "../lib/flap.ts";
import {
  launchMessage, portalAbi, proveFounder, registryAbi, type LaunchConfig,
} from "../lib/protocol.ts";
import { FORK_SOURCE, startFork, throwaway, type Actor } from "./lib/fork.ts";
import { openRaise } from "./lib/relayer.ts";
import { PARAMS, ZK, founderIdentity, seed, type Ctx } from "./lib/world.ts";

/** Gas one demo founder is prepaid for, and the most the deploying wallet should need. */
const FOUNDER_GAS = 6_000_000n;
const DEPLOYER_GAS = 25_000_000n;

const send = process.argv.includes("--send");
// Checked here so a malformed key is never echoed back in a library's error message.
if (send && !/^0x[0-9a-fA-F]{64}$/.test(process.env.DEPLOYER_KEY ?? "")) {
  throw new Error("--send needs DEPLOYER_KEY: 0x followed by 64 hex characters");
}

const real: PublicClient = createPublicClient({ chain: bscTestnet, transport: http(FORK_SOURCE) });
const fork = send ? undefined : await startFork();
const base: PublicClient = fork?.publicClient ?? real;
const rpc = fork?.url ?? FORK_SOURCE;
if ((await base.getChainId()) !== 97) throw new Error("this script only runs against BSC testnet (97)");

function actor(privateKey: Hex): Actor {
  const account = privateKeyToAccount(privateKey);
  return { privateKey, account, wallet: createWalletClient({ account, chain: bscTestnet, transport: http(rpc) }) };
}

const deployer = send ? actor(process.env.DEPLOYER_KEY as Hex) : await throwaway(fork!);

let deployerGas = 0n;
const publicClient: PublicClient = {
  ...base,
  // A public RPC is several nodes: wait a few blocks so the next read is not served by one that is behind.
  waitForTransactionReceipt: async (args) => {
    const receipt = await base.waitForTransactionReceipt({ ...args, confirmations: send ? 3 : 1 });
    if (receipt.from.toLowerCase() === deployer.account.address.toLowerCase()) deployerGas += receipt.gasUsed;
    return receipt;
  },
};

const fee = await publicClient.readContract({ address: POOL_PORTAL, abi: portalAbi, functionName: "SALT_LOCK_FEE" });
const gasPrice = await real.getGasPrice();
const realMaxFee = (await real.estimateFeesPerGas()).maxFeePerGas;
/** What the deploying wallet must hold before anything is sent, at the given fee. */
const needed = (maxFee: bigint) => 8n * (PARAMS.firstBuy + FOUNDER_GAS * maxFee) + DEPLOYER_GAS * maxFee + fee;

// Founders are funded at what the target chain will actually charge them (a fork's fee differs from testnet's).
const { maxFeePerGas } = await publicClient.estimateFeesPerGas();
const perFounder = PARAMS.firstBuy + FOUNDER_GAS * maxFeePerGas;

if (send) {
  // All or nothing: running out halfway would spend the money and prove nothing.
  const balance = await publicClient.getBalance({ address: deployer.account.address });
  if (balance < needed(maxFeePerGas)) {
    console.error(
      `Nothing was sent. ${deployer.account.address} holds ${formatEther(balance)} tBNB ` +
        `and needs ${formatEther(needed(maxFeePerGas))} tBNB.`,
    );
    process.exit(1);
  }
}

const ctx: Ctx = { publicClient, gas: 0n };
const keys = Array.from({ length: 8 }, () => generatePrivateKey());
if (send) {
  // Kept so the leftover test BNB in the demo wallets is not lost: one file per run. `.env*` is gitignored.
  writeFileSync(new URL(`../.env.live-proof-${Date.now()}`, import.meta.url), `FOUNDER_KEYS=${keys.join(",")}\n`, {
    mode: 0o600, flag: "wx",
  });
}
const founders = keys.map(actor);
for (const founder of founders) {
  const hash = await deployer.wallet.sendTransaction({ to: founder.account.address, value: perFounder });
  ctx.gas += (await publicClient.waitForTransactionReceipt({ hash })).gasUsed;
}
console.log("8 demo founder wallets funded");

const fromBlock = await publicClient.getBlockNumber();
const world = await seed(ctx, deployer, founders, 8, "demo founders: rebuild from TokenCreated logs");
const contracts = { semaphore: world.semaphore, registry: world.registry, factory: world.factory };
console.log("contracts", contracts);
console.log("8 founders enrolled; list built from blocks", world.list.fromBlock, "to", world.list.toBlock);

// Chosen at random and never printed or saved: the public record must not say which founder opened the raise.
const identity = await founderIdentity(founders[randomInt(founders.length)], world.registry);
const block = await publicClient.getBlock();
const config: LaunchConfig = {
  name: "Second Act", symbol: "ACT2", meta: "bafkreig4y5nwb4izyilbbmiydumvkld446d4k7j4ohg3x3q2lfel3fo4yq",
  salt: mineSalt(POOL_PORTAL, POOL_TAX_TOKEN_IMPL, toHex(randomBytes(16))).salt,
  targetRaise: PARAMS.minTarget, saleDuration: 30n * 86_400n, openBy: block.timestamp + 3600n,
  payout: privateKeyToAccount(generatePrivateKey()).address,
};
const view = { address: world.registry, abi: registryAbi } as const;
const proof = await proveFounder(
  identity,
  await publicClient.readContract({ ...view, functionName: "allLeaves" }),
  launchMessage(97, world.factory, config),
  await publicClient.readContract({ ...view, functionName: "SCOPE" }),
  ZK,
);
const opened = await openRaise({ publicClient, actor: deployer, factory: world.factory, port: 0 }, config, proof);
ctx.gas += opened.gasUsed;
console.log("raise opened", opened.launcher, "tx", opened.hash);

// The evidence, for the submission.
const record = new URL(send ? "../docs/gates/live-proof.json" : "../cache/live-proof-dry-run.json", import.meta.url);
mkdirSync(new URL(".", record), { recursive: true });
writeFileSync(record, `${JSON.stringify({
  onPublicChain: send,
  chainId: 97,
  at: new Date().toISOString(),
  contracts,
  list: { fromBlock: world.list.fromBlock, toBlock: world.list.toBlock, root: world.list.root },
  demoFounders: founders.map((founder, i) => ({ address: founder.account.address, token: world.tokens[i] })),
  raise: { launcher: opened.launcher, tx: opened.hash, payout: config.payout },
  ...(send && { explorer: `https://testnet.bscscan.com/tx/${opened.hash}` }),
}, null, 2)}\n`);

// What the hosted page reads to show this raise. No relayer, so it is read-only.
const site = new URL(send ? "../web/public/config.json" : "../cache/config-dry-run.json", import.meta.url);
writeFileSync(site, `${JSON.stringify({
  rpcUrl: FORK_SOURCE,
  relayerUrl: "",
  registry: world.registry,
  factory: world.factory,
  relayer: deployer.account.address,
  fromBlock: fromBlock.toString(),
}, null, 2)}\n`);

const firstBuys = PARAMS.firstBuy * 8n;
const spent = ctx.gas * gasPrice + firstBuys + fee;
const leaves = 8n * (PARAMS.firstBuy + FOUNDER_GAS * realMaxFee) + deployerGas * gasPrice + fee;
console.log(`
${send ? "Sent on BSC testnet" : "DRY RUN on a local fork: nothing was sent"}
  gas                  ${ctx.gas} at ${Number(gasPrice) / 1e9} gwei = ${formatEther(ctx.gas * gasPrice)} tBNB
  8 first buys         ${formatEther(firstBuys)} tBNB
  salt-lock fee        ${formatEther(fee)} tBNB
  spent                ${formatEther(spent)} tBNB
  leaves your wallet   ${formatEther(leaves)} tBNB (the rest of the founders' prepaid gas stays in their wallets)
  must hold to start   ${formatEther(needed(realMaxFee))} tBNB (deploying wallet's own gas: ${deployerGas} of ${DEPLOYER_GAS})
  record               ${record.pathname.split("/").slice(-2).join("/")}`);
fork?.stop();
process.exit(0);
