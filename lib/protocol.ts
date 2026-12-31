// Shared by the page, the relayer and the scripts. Browser-safe: no Node imports.
import { Group, Identity, generateProof, type SemaphoreProof } from "@semaphore-protocol/core";
import { StandardMerkleTree } from "@openzeppelin/merkle-tree";
import { encodeAbiParameters, keccak256, parseAbi, parseAbiParameters, type Address, type Hex } from "viem";

/** Matches the vendored proving files in web/public/zk. */
export const TREE_DEPTH = 16;
/** `FounderRegistry.MIN_FOUNDERS`. */
export const MIN_FOUNDERS = 8;

// One literal each: a concatenated string loses the type viem reads the ABI from.
const CONFIG = "(string name, string symbol, string meta, bytes32 salt, uint256 targetRaise, uint64 saleDuration, uint64 openBy, address payout)";
const PROOF = "(uint256 merkleTreeDepth, uint256 merkleTreeRoot, uint256 nullifier, uint256 message, uint256 scope, uint256[8] points)";

export const registryAbi = parseAbi([
  `function enrol(address token, bytes32[] listProof, ${PROOF} own)`,
  "function commitmentOf(address creator) view returns (uint256)",
  "function ENROL_SCOPE() view returns (uint256)",
  "function remove(uint256 commitment, uint256[] siblings)",
  "function publishList(bytes32 root, string uri)",
  "function setFactory(address factory)",
  "function passes(address token) view returns (bool)",
  "function allLeaves() view returns (uint256[])",
  "function activeMembers() view returns (uint256)",
  "function enrolled(address creator) view returns (bool)",
  "function members(uint256 commitment) view returns (address creator, address token, uint256 index)",
  "function holderOf(uint256 nullifier) view returns (address)",
  "function listRoot() view returns (bytes32)",
  "function listUri() view returns (string)",
  "function SCOPE() view returns (uint256)",
  "function MIN_FOUNDERS() view returns (uint256)",
  "event Enrolled(address indexed creator, address indexed token, uint256 commitment)",
  "event Removed(address indexed creator, address indexed token, uint256 commitment)",
  "error AlreadyEnrolled()",
  "error IdentityIsPermanent()",
  "error NotListed()",
  "error TokenFailsTest(address token)",
  "error TooFewFounders(uint256 active)",
  "error WrongScope()",
  "error WrongMessage()",
  "error ProofAlreadyUsed()",
  "error RecordInUse(address launcher)",
  "error StaleGroup()",
  "error InvalidProof()",
]);

export const factoryAbi = parseAbi([
  `function messageFor(${CONFIG} c) view returns (uint256)`,
  "function launchers() view returns (address[])",
  "function minTarget() view returns (uint256)",
  "event RaiseOpened(address indexed launcher, uint256 indexed nullifier, uint256 founders, address payout)",
  "error BadConfig()",
  "error ProofExpired()",
]);

export const launcherAbi = parseAbi([
  "function contribute() payable",
  "function claim()",
  "function refund()",
  "function freeRecord()",
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function raised() view returns (uint256)",
  "function targetRaise() view returns (uint256)",
  "function saleDeadline() view returns (uint256)",
  "function launchedAt() view returns (uint256)",
  "function token() view returns (address)",
  "function pool() view returns (address)",
  "function payout() view returns (address)",
  "function nullifier() view returns (uint256)",
  "function crowd() view returns (uint256)",
  "function openedBlock() view returns (uint256)",
  "function contributions(address) view returns (uint256)",
  "function claimed(address) view returns (bool)",
  "function recordFreed() view returns (bool)",
  "function probation() view returns (uint256)",
  "error SaleClosed()",
  "error SaleOpen()",
  "error BadAmount()",
  "error NotLaunched()",
  "error AlreadyLaunched()",
  "error NothingToTake()",
  "error RecordStillHeld()",
]);

export const portalAbi = parseAbi([
  "function newLauncher(address factory, bytes data) payable returns (address launcher)",
  "function SALT_LOCK_FEE() view returns (uint256)",
]);

export interface LaunchConfig {
  name: string;
  symbol: string;
  meta: string;
  salt: Hex;
  targetRaise: bigint;
  saleDuration: bigint;
  openBy: bigint;
  payout: Address;
}

/** What a creator wallet signs to get its founder secret. Deterministic, so there is nothing to back up. */
export function identityMessage(registry: Address, chainId: number): string {
  return [
    "Masked Founder: create my founder secret.",
    "",
    "Anyone holding this signature can launch as you, and can tell which raises were yours.",
    "Sign it only on a page you trust.",
    `Registry: ${registry}`,
    `Chain: ${chainId}`,
  ].join("\n");
}

export const identityFromSignature = (signature: Hex) => new Identity(signature);

/** The published list of (creator, token) pairs; `FounderRegistry.enrol` verifies against its root. */
export function listTree(pairs: [Address, Address][]) {
  return StandardMerkleTree.of(pairs, ["address", "address"]);
}

export function listProof(pairs: [Address, Address][], creator: Address, token: Address): Hex[] {
  const tree = listTree(pairs);
  for (const [i, [c, t]] of tree.entries()) {
    if (c.toLowerCase() === creator.toLowerCase() && t.toLowerCase() === token.toLowerCase()) {
      return tree.getProof(i) as Hex[];
    }
  }
  throw new Error("this wallet and token are not in the published list");
}

export interface ZkFiles {
  wasm: string;
  zkey: string;
}

/** Proof that `identity` is among `leaves` (zero where removed), signed over the launch `message`. */
export async function proveFounder(
  identity: Identity, leaves: readonly bigint[], message: bigint, scope: bigint, zk: ZkFiles,
): Promise<SemaphoreProof> {
  const group = new Group([...leaves]);
  if (group.indexOf(identity.commitment) < 0) throw new Error("this wallet is not an enrolled founder");
  // A dishonest RPC could serve a short list to narrow down who is proving.
  if (leaves.filter((leaf) => leaf !== 0n).length < MIN_FOUNDERS) throw new Error("TooFewFounders");
  return generateProof(identity, group, message, scope, TREE_DEPTH, zk);
}

/** Proof, for enrolment, that `sender` holds the identity's secret: membership of the group holding only itself. */
export async function proveOwnership(identity: Identity, sender: Address, enrolScope: bigint, zk: ZkFiles) {
  const group = new Group([identity.commitment]);
  return proofStruct(await generateProof(identity, group, BigInt(sender), enrolScope, TREE_DEPTH, zk));
}

/** A Semaphore proof as the contracts take it. */
export function proofStruct(proof: SemaphoreProof) {
  return {
    merkleTreeDepth: BigInt(proof.merkleTreeDepth),
    merkleTreeRoot: BigInt(proof.merkleTreeRoot),
    nullifier: BigInt(proof.nullifier),
    message: BigInt(proof.message),
    scope: BigInt(proof.scope),
    points: proof.points.map(BigInt) as unknown as readonly [
      bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint,
    ],
  };
}

const MESSAGE = parseAbiParameters(`uint256 chainId, address factory, ${CONFIG} config`);

/** `FounderLauncherFactory.messageFor`, computed here so the RPC never sees the launch before it is public. */
export function launchMessage(chainId: number, factory: Address, config: LaunchConfig): bigint {
  return BigInt(keccak256(encodeAbiParameters(MESSAGE, [BigInt(chainId), factory, config])));
}

const LAUNCH_DATA = parseAbiParameters(`${CONFIG} config, ${PROOF} proof`);

/** The `data` argument of `Portal.newLauncher` for this factory. */
export function encodeLaunch(config: LaunchConfig, proof: SemaphoreProof): Hex {
  return encodeAbiParameters(LAUNCH_DATA, [config, proofStruct(proof)]);
}

/** The relayer's wire format: bigints as decimal strings. */
export const toJson = (value: unknown) => JSON.stringify(value, (_, v) => (typeof v === "bigint" ? v.toString() : v));
