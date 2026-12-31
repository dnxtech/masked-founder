// Flap addresses on BSC testnet and the calls the scripts make to it.
import {
  concatHex, encodeAbiParameters, getContractAddress, keccak256, parseAbi, toHex, zeroAddress, type Address, type Hex,
} from "viem";

export const POOL_PORTAL = "0x000042108465206185A077Edc3F3fd2b49060000" as const;
export const CURVE_PORTAL = "0x5bEacaF7ABCbB3aB280e80D007FD31fcE26510e9" as const;
export const CURVE_TAX_TOKEN_IMPL = "0xE6Ff967a887084c16D0fD71548CF709542cc1557" as const;
export const POOL_TAX_TOKEN_IMPL = "0x7777c57ff7dc441c1715b2e36fa581c48B782222" as const;
export const WBNB = "0xae13d989daC2f0dEbFf460aC112a837C89BAa7cd" as const;

const NEW_TOKEN = "(string name, string symbol, string meta, uint8 dexThresh, bytes32 salt, uint8 migratorType, " +
  "address quoteToken, uint256 quoteAmt, address beneficiary, bytes permitData, bytes32 extensionID, " +
  "bytes extensionData, uint8 dexId, uint8 lpFeeProfile, uint16 buyTaxRate, uint16 sellTaxRate, uint64 taxDuration, " +
  "uint64 antiFarmerDuration, uint16 mktBps, uint16 deflationBps, uint16 dividendBps, uint16 lpBps, " +
  "uint256 minimumShareBalance, address dividendToken, address commissionReceiver, uint8 tokenVersion)";

export const curveAbi = parseAbi([
  `function newTokenV6(${NEW_TOKEN} params) payable returns (address token)`,
  "event TokenCreated(uint256 ts, address creator, uint256 nonce, address token, string name, string symbol, string meta)",
]);

/** Flap wants vanity addresses, so search for a CREATE2 salt whose token ends in 7777. */
export function mineSalt(portal: Address, implementation: Address, seed: string): { salt: Hex; token: Address } {
  const bytecodeHash = keccak256(concatHex([
    "0x3d602d80600a3d3981f3363d3d373d3d3d363d73", implementation, "0x5af43d82803e903d91602b57fd5bf3",
  ]));
  for (let i = 0; ; i++) {
    const salt = keccak256(toHex(`${seed}/${i}`));
    const token = getContractAddress({ opcode: "CREATE2", from: portal, salt, bytecodeHash });
    if (token.endsWith("7777")) return { salt, token };
  }
}

/** A small tax token on the bonding curve, with the creator's first buy of `firstBuy` wei. */
export function curveTokenParams(name: string, symbol: string, salt: Hex, creator: Address, firstBuy: bigint) {
  return {
    name, symbol, meta: "bafkreig4y5nwb4izyilbbmiydumvkld446d4k7j4ohg3x3q2lfel3fo4yq", dexThresh: 1, salt,
    migratorType: 1, quoteToken: zeroAddress, quoteAmt: firstBuy, beneficiary: creator, permitData: "0x" as Hex,
    extensionID: toHex(0, { size: 32 }), extensionData: "0x" as Hex, dexId: 0, lpFeeProfile: 0, buyTaxRate: 300,
    sellTaxRate: 500, taxDuration: 31_536_000n, antiFarmerDuration: 3600n, mktBps: 10_000, deflationBps: 0,
    dividendBps: 0, lpBps: 0, minimumShareBalance: 0n, dividendToken: zeroAddress,
    commissionReceiver: zeroAddress, tokenVersion: 6,
  };
}
