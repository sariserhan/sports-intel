import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { canonicalJson, sha256 } from "../../canonical.js";
import { CONTRACT_MAJOR, type ContractSnapshot, readContract, snapshotSchema } from "./contract.js";

export type ExportManifest = {
  contractVersion: string;
  sha256: string;
  bytes: number;
  exportedAt: string;
  rows: Record<string, number>;
};

/**
 * One way by construction: it reads through the contract and writes local files.
 * Nothing in this project can write to LeagueCred. Files go in a gitignored
 * folder; they hold identities and fixtures, never member data.
 */
export async function writeExport(connectionUrl: string, directory: string, now = new Date()) {
  const snapshot = await readContract(connectionUrl);
  const body = canonicalJson(snapshot);
  const hash = sha256(body);
  const { contractVersion, ...tables } = snapshot;
  const manifest: ExportManifest = {
    contractVersion,
    sha256: hash,
    bytes: Buffer.byteLength(body),
    exportedAt: now.toISOString(),
    rows: Object.fromEntries(Object.entries(tables).map(([name, rows]) => [name, rows.length])),
  };

  await mkdir(directory, { recursive: true });
  const stem = join(directory, `leaguecred-contract-${contractVersion}-${hash.slice(0, 12)}`);
  await writeFile(`${stem}.json`, body);
  await writeFile(`${stem}.manifest.json`, JSON.stringify(manifest, null, 2));
  return { path: `${stem}.json`, manifest };
}

/** Refuses a file that was altered, truncated, or carries an unapproved field. */
export async function readExport(path: string): Promise<ContractSnapshot> {
  const body = await readFile(path, "utf8");
  const manifest = JSON.parse(await readFile(path.replace(/\.json$/, ".manifest.json"), "utf8")) as ExportManifest;
  if (sha256(body) !== manifest.sha256) throw new Error(`${path} does not match its manifest.`);
  if (!manifest.contractVersion.startsWith(`${CONTRACT_MAJOR}.`)) throw new Error(`Export version ${manifest.contractVersion} is not supported.`);
  return snapshotSchema.parse(JSON.parse(body));
}
