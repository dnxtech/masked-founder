// SIMULATION: the whole flow on a local fork of BSC testnet, with real Semaphore proofs and Flap's live contracts as
// forked. Nothing is sent to any real chain and no real funds move.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { parseEther, toHex, type Address } from "viem";
import { POOL_PORTAL, POOL_TAX_TOKEN_IMPL, mineSalt } from "../lib/flap.ts";
import {
  factoryAbi, launcherAbi, proveFounder, registryAbi, toJson, type LaunchConfig,
} from "../lib/protocol.ts";
import { freePort, startFork, throwaway, type Actor } from "./lib/fork.ts";
import { startRelayer } from "./lib/relayer.ts";
import { founderIdentity, seed, type Ctx } from "./lib/world.ts";

const zk = {
  wasm: fileURLToPath(new URL("../web/public/zk/semaphore-16.wasm", import.meta.url)),
  zkey: fileURLToPath(new URL("../web/public/zk/semaphore-16.zkey", import.meta.url)),
};
const step = (text: string) => console.log(`ok  ${text}`);

const fork = await startFork();
let relayer: Awaited<ReturnType<typeof startRelayer>> | undefined;
try {
  console.log("SIMULATION on a local fork of BSC testnet. Nothing reaches a real chain.\n");
  const ctx: Ctx = { publicClient: fork.publicClient, gas: 0n };
  const deployer = await throwaway(fork);
  const relayerActor = await throwaway(fork);
  const backer = await throwaway(fork);
  const founders: Actor[] = [];
  for (let i = 0; i < 9; i++) founders.push(await throwaway(fork, 1n));
  const startBlock = await fork.publicClient.getBlockNumber();

  const world = await seed(ctx, deployer, founders, 8, "list.json");
  const read = <T>(address: Address, abi: any, functionName: string, args: unknown[] = []) =>
    fork.publicClient.readContract({ address, abi, functionName, args }) as Promise<T>;
  assert.equal(await read(world.registry, registryAbi, "activeMembers"), 8n);
  step("8 of 9 demo founders enrolled, each the creator of a Flap bonding-curve token");

  relayer = await startRelayer({
    publicClient: fork.publicClient, actor: relayerActor, factory: world.factory,
    port: await freePort(),
  });

  const now = async () => (await fork.publicClient.getBlock()).timestamp;
  const secret = founders[3]; // which of the eight this is never leaves this process
  const identity = await founderIdentity(secret, world.registry);

  async function attempt(payout: Address, label: string, prover = identity) {
    const config: LaunchConfig = {
      name: label, symbol: "ACT2", meta: "bafkreig4y5nwb4izyilbbmiydumvkld446d4k7j4ohg3x3q2lfel3fo4yq",
      salt: mineSalt(POOL_PORTAL, POOL_TAX_TOKEN_IMPL, toHex(randomBytes(16))).salt,
      targetRaise: parseEther("2.6"), saleDuration: 86_400n, openBy: (await now()) + 3600n, payout,
    };
    const message = await read<bigint>(world.factory, factoryAbi, "messageFor", [config]);
    const scope = await read<bigint>(world.registry, registryAbi, "SCOPE");
    const leaves = await read<bigint[]>(world.registry, registryAbi, "allLeaves");
    const started = Date.now();
    const proof = await proveFounder(prover, leaves, message, scope, zk);
    const provingMs = Date.now() - started;
    const response = await fetch(`${relayer!.url}/open`, { method: "POST", body: toJson({ config, proof }) });
    return { status: response.status, body: await response.json(), proof, provingMs };
  }

  // The fresh address: never funded, never sent a transaction.
  const fresh = await throwaway(fork, 0n);
  const first = await attempt(fresh.account.address, "Second Act");
  assert.equal(first.status, 200, first.body.error);
  const launcher = first.body.launcher as Address;
  step(`raise opened by the relayer (proof built in ${first.provingMs} ms, ${first.body.gasUsed} gas)`);

  const open = await fork.publicClient.getTransaction({ hash: first.body.hash });
  assert.equal(open.from.toLowerCase(), relayerActor.account.address.toLowerCase());
  const oldWallets = new Set(founders.map((f) => f.account.address.toLowerCase()));
  const newWallet = fresh.account.address.toLowerCase();
  for (let n = startBlock + 1n; n <= (await fork.publicClient.getBlockNumber()); n++) {
    const block = await fork.publicClient.getBlock({ blockNumber: n, includeTransactions: true });
    for (const tx of block.transactions) {
      const ends = [tx.from.toLowerCase(), tx.to?.toLowerCase()];
      assert.ok(!(ends.includes(newWallet) && ends.some((a) => a && oldWallets.has(a))), "old and new wallet linked");
      assert.ok(!(oldWallets.has(ends[0]!) && ends[1] === launcher.toLowerCase()), "an old wallet touched the raise");
    }
  }
  assert.equal(await fork.publicClient.getTransactionCount({ address: fresh.account.address }), 0);
  step("no transaction links any enrolled wallet to the new one or to the raise");

  const second = await attempt((await throwaway(fork, 0n)).account.address, "Side Door");
  assert.equal(second.status, 400);
  assert.equal(second.body.error, "RecordInUse");
  step("a second raise on the same record is rejected: RecordInUse");

  const outsider = founders[8];
  await assert.rejects(
    async () => attempt(fresh.account.address, "Outsider", await founderIdentity(outsider, world.registry)),
    /not an enrolled founder/,
  );
  step("a listed creator who never enrolled cannot build a proof");

  const send = async (actor: Actor, functionName: any, value?: bigint) => {
    const hash = await actor.wallet.writeContract({ address: launcher, abi: launcherAbi, functionName, value } as any);
    const receipt = await fork.publicClient.waitForTransactionReceipt({ hash });
    assert.equal(receipt.status, "success", `${functionName} reverted`);
  };
  await send(backer, "contribute", parseEther("2.6"));
  const token = await read<Address>(launcher, launcherAbi, "token");
  assert.ok(token.endsWith("7777"));
  step(`target reached: Flap created ${token} with its pool`);

  await send(backer, "claim");
  const balanceAbi = [{
    type: "function", name: "balanceOf", stateMutability: "view",
    inputs: [{ name: "", type: "address" }], outputs: [{ type: "uint256" }],
  }] as const;
  assert.equal(await read(token, balanceAbi, "balanceOf", [backer.account.address]), parseEther("500000"));
  step("the backer claimed the backer half");

  await fork.testClient.increaseTime({ seconds: 3600 });
  await fork.testClient.mine({ blocks: 1 });
  await send(backer, "freeRecord");
  const third = await attempt((await throwaway(fork, 0n)).account.address, "Third Act");
  assert.equal(third.status, 200, third.body.error);
  step("after probation with the pool intact, the record is free and the founder can raise again");

  console.log("\nSIMULATION PASSED.");
} finally {
  relayer?.close();
  fork.stop();
}
process.exit(0);
