// SIMULATION: the whole flow on a local fork of BSC testnet, with real Semaphore proofs and Flap's live contracts as
// forked. Nothing is sent to any real chain and no real funds move.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { BaseError, ContractFunctionRevertedError, parseEther, toHex, type Address } from "viem";
import { POOL_PORTAL, POOL_TAX_TOKEN_IMPL, mineSalt } from "../lib/flap.ts";
import {
  factoryAbi, launchMessage, launcherAbi, listProof, proveFounder, proveOwnership, registryAbi, toJson,
  type LaunchConfig,
} from "../lib/protocol.ts";
import { freePort, startFork, throwaway, type Actor } from "./lib/fork.ts";
import { startRelayer } from "./lib/relayer.ts";
import { ZK, createPastToken, founderIdentity, publishList, seed, type Ctx } from "./lib/world.ts";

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

  const refusal = async (simulation: Promise<unknown>) => {
    try {
      await simulation;
    } catch (error) {
      const reverted = (error as BaseError).walk((e) => e instanceof ContractFunctionRevertedError);
      return (reverted as ContractFunctionRevertedError).data?.errorName;
    }
    return "accepted";
  };

  // The ninth founder, not yet enrolled, is front-run: a copy of their proof sent from another address.
  const ninth = founders[8];
  const ninthIdentity = await founderIdentity(ninth, world.registry);
  const enrolScope = await read<bigint>(world.registry, registryAbi, "ENROL_SCOPE");
  const own = await proveOwnership(ninthIdentity, ninth.account.address, enrolScope, ZK);
  // Their own proof is good; the same proof from anyone else must not be.
  // The front-runner is a listed creator too, so only the proof can stop them.
  await fork.publicClient.simulateContract({
    address: world.registry, abi: registryAbi, functionName: "enrol", account: ninth.account,
    args: [world.tokens[8], listProof(world.pairs, ninth.account.address, world.tokens[8]), own],
  });
  const copycat = await throwaway(fork, 1n);
  const copied = await createPastToken(ctx, copycat, "Copycat");
  const relisted = await publishList(ctx, deployer, world.registry, world.firstBlock, "list.json");
  assert.equal(
    await refusal(fork.publicClient.simulateContract({
      address: world.registry, abi: registryAbi, functionName: "enrol", account: copycat.account,
      args: [copied.token, listProof(relisted.pairs, copycat.account.address, copied.token), own],
    })),
    "InvalidProof",
  );
  step("a copied enrolment proof is refused for any other sender");

  const now = async () => (await fork.publicClient.getBlock()).timestamp;
  const secret = founders[3]; // which of the eight this is never leaves this process
  const identity = await founderIdentity(secret, world.registry);

  async function attempt(payout: Address, label: string, prover = identity) {
    const config: LaunchConfig = {
      name: label, symbol: "ACT2", meta: "bafkreig4y5nwb4izyilbbmiydumvkld446d4k7j4ohg3x3q2lfel3fo4yq",
      salt: mineSalt(POOL_PORTAL, POOL_TAX_TOKEN_IMPL, toHex(randomBytes(16))).salt,
      targetRaise: parseEther("2.6"), saleDuration: 86_400n, openBy: (await now()) + 3600n, payout,
    };
    const message = launchMessage(97, world.factory, config);
    assert.equal(message, await read<bigint>(world.factory, factoryAbi, "messageFor", [config]));
    const scope = await read<bigint>(world.registry, registryAbi, "SCOPE");
    const leaves = await read<bigint[]>(world.registry, registryAbi, "allLeaves");
    const started = Date.now();
    const proof = await proveFounder(prover, leaves, message, scope, ZK);
    const provingMs = Date.now() - started;
    const response = await fetch(`${relayer!.url}/open`, { method: "POST", body: toJson({ config, proof }) });
    return { status: response.status, body: await response.json(), proof, config, leaves, provingMs };
  }

  // The fresh address: never funded, never sent a transaction.
  const fresh = await throwaway(fork, 0n);
  const first = await attempt(fresh.account.address, "Second Act");
  assert.equal(first.status, 200, first.body.error);
  const launcher = first.body.launcher as Address;
  step(`raise opened by the relayer (proof built in ${first.provingMs} ms, ${first.body.gasUsed} gas)`);

  const open = await fork.publicClient.getTransaction({ hash: first.body.hash });
  assert.equal(open.from.toLowerCase(), relayerActor.account.address.toLowerCase());
  const receipt = await fork.publicClient.getTransactionReceipt({ hash: first.body.hash });
  const published = [open.input, ...receipt.logs.flatMap((log) => [log.data, ...log.topics])].join("").toLowerCase();
  const commitments = first.leaves.map((leaf) => leaf.toString(16).padStart(64, "0"));
  const enrolledSide = [...founders.map((f) => f.account.address), ...world.tokens].map((a) => a.slice(2).toLowerCase());
  for (const value of [...enrolledSide, ...commitments]) {
    assert.ok(!published.includes(value), `the raise transaction carries ${value}`);
  }
  assert.ok(published.includes(fresh.account.address.slice(2).toLowerCase()), "the search finds what is there");
  assert.equal(await fork.publicClient.getTransactionCount({ address: fresh.account.address }), 0);
  assert.equal(await fork.publicClient.getBalance({ address: fresh.account.address }), 0n);
  step("the raise carries no enrolled wallet, token or commitment; the new wallet never sent or received anything");

  const second = await attempt((await throwaway(fork, 0n)).account.address, "Side Door");
  assert.equal(second.status, 400);
  assert.equal(second.body.error, "RecordInUse");
  step("a second raise on the same record is rejected: RecordInUse");

  const outsider = founders[8];
  await assert.rejects(
    async () => attempt(fresh.account.address, "Outsider", await founderIdentity(outsider, world.registry)),
    /not an enrolled founder/,
  );
  step("the page's own check refuses a listed creator who never enrolled");

  // The real verifier, not only the page, refuses a proof that was tampered with or made over a crowd of one's own.
  const other = await attempt((await throwaway(fork, 0n)).account.address, "Tamper");
  const tampered = { ...other.proof, nullifier: (BigInt(other.proof.nullifier) + 1n).toString() };
  const outsiderCrowd = await proveFounder(
    ninthIdentity, [...other.leaves, ninthIdentity.commitment], launchMessage(97, world.factory, other.config),
    await read<bigint>(world.registry, registryAbi, "SCOPE"), ZK,
  );
  for (const [proof, expected] of [[tampered, "InvalidProof"], [outsiderCrowd, "StaleGroup"]] as const) {
    const body = toJson({ config: other.config, proof });
    const response: Response = await fetch(`${relayer.url}/open`, { method: "POST", body });
    assert.equal(((await response.json()) as { error: string }).error, expected);
  }
  step("a tampered proof and a proof over an invented crowd are refused on-chain");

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
