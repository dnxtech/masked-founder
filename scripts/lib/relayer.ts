// Sends `newLauncher` for a founder, so the fresh address they launch from needs no gas and no funding link.
// It learns the config and the proof, which the chain shows anyway, and the sender's network address.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { BaseError, ContractFunctionRevertedError, parseEventLogs, type Address, type PublicClient } from "viem";
import type { SemaphoreProof } from "@semaphore-protocol/core";
import { encodeLaunch, factoryAbi, portalAbi, registryAbi, toJson, type LaunchConfig } from "../../lib/protocol.ts";
import { POOL_PORTAL } from "../../lib/flap.ts";
import type { Actor } from "./fork.ts";

const ABI = [...portalAbi, ...registryAbi.filter((x) => x.type === "error"), ...factoryAbi.filter((x) => x.type === "error")];
const MAX_BODY = 8_000;

export interface RelayerOptions {
  publicClient: PublicClient;
  actor: Actor;
  factory: Address;
  port: number;
  /** Origins the page may be served from. A browser request from any other is refused. */
  origins?: string[];
}

export function parseRequest(body: string): { config: LaunchConfig; proof: SemaphoreProof } {
  const { config: c, proof } = JSON.parse(body);
  return {
    config: {
      name: String(c.name), symbol: String(c.symbol), meta: String(c.meta), salt: c.salt, payout: c.payout,
      targetRaise: BigInt(c.targetRaise), saleDuration: BigInt(c.saleDuration), openBy: BigInt(c.openBy),
    },
    proof,
  };
}

/** The contract error's name, which is all the founder needs to know. */
export function reason(error: unknown): string {
  if (error instanceof BaseError) {
    const reverted = error.walk((e) => e instanceof ContractFunctionRevertedError);
    if (reverted instanceof ContractFunctionRevertedError) {
      return reverted.data?.errorName ?? reverted.reason ?? reverted.signature ?? "reverted";
    }
    return error.shortMessage;
  }
  return error instanceof Error ? error.message : String(error);
}

export async function openRaise(options: RelayerOptions, config: LaunchConfig, proof: SemaphoreProof) {
  const { publicClient, actor, factory } = options;
  const fee = await publicClient.readContract({ address: POOL_PORTAL, abi: portalAbi, functionName: "SALT_LOCK_FEE" });
  // Simulate first: a bad proof costs the relayer nothing.
  const { request } = await publicClient.simulateContract({
    address: POOL_PORTAL, abi: ABI, functionName: "newLauncher", args: [factory, encodeLaunch(config, proof)],
    value: fee, account: actor.account,
  });
  const hash = await actor.wallet.writeContract(request);
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  const [opened] = parseEventLogs({ abi: factoryAbi, eventName: "RaiseOpened", logs: receipt.logs });
  if (receipt.status !== "success" || !opened) throw new Error("the raise did not open");
  return { launcher: opened.args.launcher, hash, gasUsed: receipt.gasUsed };
}

export async function startRelayer(options: RelayerOptions) {
  // One send at a time, so two requests never race for a nonce.
  let queue: Promise<unknown> = Promise.resolve();

  const allowed = new Set(options.origins);
  const reply = (res: ServerResponse, status: number, body: unknown) => {
    const origin = res.req.headers.origin;
    res.writeHead(status, {
      "content-type": "application/json",
      ...(origin && allowed.has(origin) ? { "access-control-allow-origin": origin } : {}),
      "access-control-allow-headers": "content-type",
    });
    res.end(toJson(body));
  };

  const read = async (req: IncomingMessage) => {
    let body = "";
    for await (const chunk of req) {
      body += chunk;
      if (body.length > MAX_BODY) throw new Error("request too large");
    }
    return body;
  };

  const server = createServer(async (req, res) => {
    // Scripts send no Origin; a browser always does, so another website cannot spend the relayer's money.
    if (req.headers.origin && !allowed.has(req.headers.origin)) return reply(res, 403, { error: "origin not allowed" });
    if (req.method === "OPTIONS") return reply(res, 204, {});
    if (req.method !== "POST" || req.url !== "/open") return reply(res, 404, { error: "not found" });
    try {
      const { config, proof } = parseRequest(await read(req));
      const run = queue.then(() => openRaise(options, config, proof));
      queue = run.catch(() => {});
      reply(res, 200, await run);
    } catch (error) {
      reply(res, 400, { error: reason(error) });
    }
  });
  await new Promise<void>((resolve) => server.listen(options.port, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${options.port}`, close: () => server.close() };
}
