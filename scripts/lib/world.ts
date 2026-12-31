// Deploys the project and creates its demo founders. Used on a fork by the end-to-end run and the demo, and by the
// live-proof script. The demo founders are throwaway wallets of this project, not real projects.
import { parseEventLogs, parseEther, type Address, type PublicClient } from "viem";
import { CURVE_PORTAL, CURVE_TAX_TOKEN_IMPL, WBNB, curveAbi, curveTokenParams, mineSalt } from "../../lib/flap.ts";
import {
  identityFromSignature, identityMessage, listProof, listTree, registryAbi,
} from "../../lib/protocol.ts";
import { deploy, type Actor } from "./fork.ts";
import { creatorPairs } from "./list.ts";

export const PARAMS = {
  /** Demo bar for the old-token test; production would accept only tokens listed on a DEX. */
  minReserve: parseEther("0.0005"),
  firstBuy: parseEther("0.001"),
  /** Flap's floor for this shape is $1,500, which is 2.5 tBNB at testnet's $600. */
  minTarget: parseEther("2.6"),
  probation: 3600n,
  minPoolBnb: parseEther("1"),
};

export interface Ctx {
  publicClient: PublicClient;
  gas: bigint;
}

async function confirm(ctx: Ctx, hash: `0x${string}`) {
  const receipt = await ctx.publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`transaction ${hash} reverted`);
  ctx.gas += receipt.gasUsed;
  return receipt;
}

export async function deployContracts(ctx: Ctx, deployer: Actor) {
  const put = async (name: string, args: unknown[] = [], libraries?: Record<string, Address>) => {
    const contract = await deploy(ctx, deployer, name, args, { libraries });
    ctx.gas += contract.gasUsed;
    return contract;
  };
  const poseidon = await put("PoseidonT3");
  const verifier = await put("SemaphoreVerifier");
  const semaphore = await put("Semaphore", [verifier.address], { PoseidonT3: poseidon.address });
  const registry = await put("FounderRegistry", [
    semaphore.address, CURVE_PORTAL, deployer.account.address, PARAMS.minReserve,
  ]);
  const factory = await put("FounderLauncherFactory", [
    registry.address, WBNB, PARAMS.minTarget, PARAMS.probation, PARAMS.minPoolBnb,
  ]);
  await confirm(ctx, await deployer.wallet.writeContract({
    address: registry.address, abi: registryAbi, functionName: "setFactory", args: [factory.address],
  }));
  return { semaphore: semaphore.address, registry: registry.address, factory: factory.address };
}

export async function createPastToken(ctx: Ctx, creator: Actor, name: string) {
  const { salt, token } = mineSalt(CURVE_PORTAL, CURVE_TAX_TOKEN_IMPL, `${creator.account.address}/${name}`);
  const receipt = await confirm(ctx, await creator.wallet.writeContract({
    address: CURVE_PORTAL, abi: curveAbi, functionName: "newTokenV6", value: PARAMS.firstBuy,
    args: [curveTokenParams(name, "PAST", salt, creator.account.address, PARAMS.firstBuy)],
  }));
  const [created] = parseEventLogs({ abi: curveAbi, eventName: "TokenCreated", logs: receipt.logs });
  if (created?.args.token !== token) throw new Error("Flap created a different token than predicted");
  return { token, block: receipt.blockNumber };
}

/** Rebuild the list from the logs of these blocks, as any third party could, and publish its root. */
export async function publishList(ctx: Ctx, publisher: Actor, registry: Address, from: bigint, uri: string) {
  const pairs = await creatorPairs(ctx.publicClient, from, await ctx.publicClient.getBlockNumber());
  await confirm(ctx, await publisher.wallet.writeContract({
    address: registry, abi: registryAbi, functionName: "publishList", args: [listTree(pairs).root as `0x${string}`, uri],
  }));
  return pairs;
}

export async function founderIdentity(founder: Actor, registry: Address) {
  return identityFromSignature(await founder.account.signMessage({ message: identityMessage(registry, 97) }));
}

export async function enrol(
  ctx: Ctx, founder: Actor, registry: Address, token: Address, pairs: [Address, Address][],
) {
  const identity = await founderIdentity(founder, registry);
  await confirm(ctx, await founder.wallet.writeContract({
    address: registry, abi: registryAbi, functionName: "enrol",
    args: [identity.commitment, token, listProof(pairs, founder.account.address, token)],
  }));
  return identity;
}

/**
 * Contracts, `tokens.length` past tokens, the published list, and the first `enrolCount` founders enrolled.
 */
export async function seed(ctx: Ctx, deployer: Actor, founders: Actor[], enrolCount: number, listUri: string) {
  const contracts = await deployContracts(ctx, deployer);
  const tokens: Address[] = [];
  let firstBlock = 0n;
  for (const [i, founder] of founders.entries()) {
    const past = await createPastToken(ctx, founder, `Past Token ${i + 1}`);
    tokens.push(past.token);
    if (i === 0) firstBlock = past.block;
  }
  const pairs = await publishList(ctx, deployer, contracts.registry, firstBlock, listUri);
  for (let i = 0; i < enrolCount; i++) await enrol(ctx, founders[i], contracts.registry, tokens[i], pairs);
  return { ...contracts, tokens, pairs, firstBlock };
}
