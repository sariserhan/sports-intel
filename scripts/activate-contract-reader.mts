/**
 * Turns on LeagueCred's read contract for Sports Intel. Run by the owner, once, or again to rotate:
 *
 *   pnpm tsx scripts/activate-contract-reader.mts ../leaguecred/.env.local PROD_DATABASE_URL_UNPOOLED
 *
 * It reads LeagueCred's owner login from that file, gives sports_intel_reader a fresh password,
 * proves the reader can see the contract and nothing else, then stores the reader's URL in this
 * repository's LEAGUECRED_CONTRACT_URL secret. No password or URL is ever printed.
 */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import postgres from "postgres";

const [envFile, variable] = process.argv.slice(2);
if (!envFile || !variable) throw new Error("Usage: activate-contract-reader.mts <env file> <variable name>");
const line = readFileSync(envFile, "utf8").split("\n").find((entry) => entry.startsWith(`${variable}=`));
if (!line) throw new Error(`${variable} is not in ${envFile}.`);
const ownerUrl = line.slice(variable.length + 1).trim().replace(/^["']|["']$/g, "");

const owner = postgres(ownerUrl, { max: 1, prepare: false, onnotice: () => {} });
const [role] = await owner<{ exists: boolean }[]>`select exists (select from pg_roles where rolname = 'sports_intel_reader') as exists`;
if (!role?.exists) throw new Error("sports_intel_reader does not exist: LeagueCred's migration 0035 has not run.");
// base64url has no quote, so the literal cannot be broken out of; ALTER ROLE takes no parameters.
const password = randomBytes(24).toString("base64url");
await owner.unsafe(`alter role sports_intel_reader login password '${password}'`);
await owner.end();

const url = new URL(ownerUrl);
url.username = "sports_intel_reader";
url.password = password;
const reader = postgres(url.toString(), { max: 1, prepare: false });
const [meta] = await reader<{ contract_version: string }[]>`select contract_version from intel_contract_v1.meta`;
const [session] = await reader<{ read_only: string }[]>`select current_setting('transaction_read_only') as read_only`;
const blocked = await reader`select 1 from public.picks limit 1`.then(() => false, () => true);
const [counts] = await reader<{ fixtures: string; teams: string }[]>`select (select count(*) from intel_contract_v1.fixtures) as fixtures, (select count(*) from intel_contract_v1.teams) as teams`;
await reader.end();
if (!blocked || session?.read_only !== "on") throw new Error("The reader can reach more than the contract. Nothing was stored.");

const secret = spawnSync("gh", ["secret", "set", "LEAGUECRED_CONTRACT_URL", "--repo", "sariserhan/sports-intel"], { input: url.toString(), stdio: ["pipe", "inherit", "inherit"] });
if (secret.status !== 0) throw new Error("gh could not store the secret.");
console.info({ host: url.hostname, contract: meta?.contract_version, readOnly: true, picksBlocked: blocked, fixtures: Number(counts?.fixtures), teams: Number(counts?.teams), secret: "LEAGUECRED_CONTRACT_URL set" });
