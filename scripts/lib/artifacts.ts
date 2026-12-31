// Reads Foundry build output and links libraries, so the scripts deploy exactly what the tests compile.
import { readFileSync } from "node:fs";
import type { Abi, Address, Hex } from "viem";

export function artifact(name: string, file = `${name}.sol`): { abi: Abi; bytecode: Hex; links: LinkRefs } {
  const json = JSON.parse(readFileSync(new URL(`../../out/${file}/${name}.json`, import.meta.url), "utf8"));
  return { abi: json.abi, bytecode: json.bytecode.object, links: json.bytecode.linkReferences ?? {} };
}

type LinkRefs = Record<string, Record<string, { start: number; length: number }[]>>;

export function link(bytecode: Hex, links: LinkRefs, libraries: Record<string, Address>): Hex {
  let code = bytecode.slice(2);
  for (const file of Object.values(links)) {
    for (const [name, refs] of Object.entries(file)) {
      const address = libraries[name];
      if (!address) throw new Error(`missing library ${name}`);
      for (const { start, length } of refs) {
        code = code.slice(0, start * 2) + address.slice(2).toLowerCase() + code.slice((start + length) * 2);
      }
    }
  }
  return `0x${code}`;
}
