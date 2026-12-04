#!/usr/bin/env node
// READ-ONLY audit of LeaderboardV2 on Base: who may have lost lives or failed claims around the smart-account bug.
// Uses only eth_getLogs / eth_getCode / eth_call on a public RPC. No keys, no signing, no transactions.
//
//   node scripts/ops/scan-lost-lives.mjs [--from-block N] [--since 2026-11-28T23:30:00Z] [--rpc URL] [--json out.json]
//
// What it can and cannot see (see docs/LOST-LIVES.md):
//   * A send that failed before it reached the chain (the old eth_sendTransaction error) leaves NO on-chain trace, and the
//     contract's lastDailyClaim / playerLives did not change, so those players simply still have their claim.
//   * A game whose startGame() landed but whose submitScore() never did IS visible: the life was spent, no score recorded.
import { JsonRpcProvider, Contract, Interface, getAddress } from "ethers";
import { writeFileSync } from "node:fs";

const LB = "0xCcF3b3678f00f5AD8036897Cf17D0b5de67EfEca";
const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, r) => (v.startsWith("--") ? [...a, [v.slice(2), r[i + 1]]] : a), []));
const RPC = args.rpc || "https://base-rpc.publicnode.com"; // current-state reads only (getCode at latest, eth_call)
const SINCE = Math.floor(Date.parse(args.since || "2026-11-28T23:30:00Z") / 1000); // PR #20 (CDP email sign-in) went live
const iface = new Interface([
  "event GameStarted(address indexed player, uint256 indexed gameId, uint256 livesLeft)",
  "event ScoreSubmitted(address indexed player, uint256 indexed gameId, uint256 score, uint256 astReward, string name)",
  "event LivesBought(address indexed player, uint256 lives, uint256 usdcPaid)",
  "event DailyLivesClaimed(address indexed player, uint256 lives)",
  "event LivesGranted(address indexed player, uint256 lives, uint256 grantId)",
  "event LivesAwarded(address indexed player, uint256 lives)",
]);
const abi = ["function playerLives(address) view returns (uint256)", "function lastDailyClaim(address) view returns (uint256)", "function nextDailyClaimAt(address) view returns (uint256)",
  "function owner() view returns (address)", "function dailyLives() view returns (uint256)", "function paused() view returns (bool)"];
const p = new JsonRpcProvider(RPC, 8453, { staticNetwork: true });
const lb = new Contract(LB, abi, p);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const retry = async (f, n = 6) => { for (let i = 0; ; i++) { try { return await f(); } catch (e) { if (i >= n) throw e; await sleep(500 * 2 ** i); } } };

// The contract was verified on Sourcify 2026-10-25, so it exists by then. Public RPCs refuse historical eth_getCode,
// so start from a block estimated at 2026-10-20 (Base makes a block every 2 s); empty early ranges cost almost nothing.
const DEPLOY_BLOCK = 53078014; // LeaderboardV2 create2 deployment, 2026-10-25 (Etherscan contract creation)
const topicsToName = Object.fromEntries(iface.fragments.filter((f) => f.type === "event").map((f) => [f.topicHash, f.name]));

// Public RPCs cap or refuse historical eth_getLogs, so logs come from the Etherscan v2 index (chain 8453):
// with ETHERSCAN_API_KEY from the environment when set (never printed), otherwise Etherscan's keyless read-only MCP.
async function keylessCall(name, argsObj) {
  const H = { "content-type": "application/json", accept: "application/json, text/event-stream" };
  const post = (body, sid) => fetch("https://mcp-keyless.etherscan.io/mcp", { method: "POST", headers: sid ? { ...H, "Mcp-Session-Id": sid } : H, body: JSON.stringify(body) });
  const init = await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "as-audit", version: "1" } } });
  const sid = init.headers.get("mcp-session-id"); await init.text();
  await (await post({ jsonrpc: "2.0", method: "notifications/initialized" }, sid)).text();
  const r = await (await post({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name, arguments: argsObj } }, sid)).text();
  const line = r.split("\n").find((l) => l.startsWith("data: ") || l.startsWith("{"));
  return JSON.parse(JSON.parse(line.replace(/^data: /, "")).result.content[0].text);
}
async function fetchLogsPage(page) {
  const offset = 1000;
  if (process.env.ETHERSCAN_API_KEY) {
    const u = new URL("https://api.etherscan.io/v2/api");
    Object.entries({ chainid: 8453, module: "logs", action: "getLogs", address: LB, fromBlock: DEPLOY_BLOCK, toBlock: "latest", page, offset, apikey: process.env.ETHERSCAN_API_KEY }).forEach(([k, v]) => u.searchParams.set(k, v));
    const j = await (await fetch(u)).json();
    if (!Array.isArray(j.result)) throw new Error("getLogs: " + String(j.result || j.message).slice(0, 120));
    return j.result;
  }
  const j = await keylessCall("get_logs", { address: LB, chainid: "8453", fromblock: DEPLOY_BLOCK, toblock: "latest", page, offset });
  if (!Array.isArray(j.result)) throw new Error("get_logs: " + (j.message || JSON.stringify(j).slice(0, 200))); // rate limit etc: retried
  return j.result;
}
const head = await retry(() => p.getBlockNumber());
const events = [];
for (let page = 1; page <= 10; page++) {
  const logs = await retry(() => fetchLogsPage(page));
  for (const l of logs) {
    const name = topicsToName[l.topics[0]]; if (!name) continue;
    const d = iface.parseLog({ topics: l.topics, data: l.data });
    events.push({ name, a: d.args, block: Number(l.blockNumber), tx: l.transactionHash, t: Number(l.timeStamp) });
  }
  console.error(`logs page ${page}: ${logs.length}`);
  if (logs.length < 1000) break;
}
const start = DEPLOY_BLOCK;

const W = new Map(); // wallet -> stats
const w = (addr) => { const k = getAddress(addr); if (!W.has(k)) W.set(k, { addr: k, claims: 0, buys: 0, grants: 0, awards: 0, started: new Map(), submitted: new Set(), first: null, last: null, inWindow: 0 }); return W.get(k); };
for (const e of events) {
  const s = w(e.a.player); s.first ??= e.t; s.last = e.t; if (e.t >= SINCE) s.inWindow++;
  if (e.name === "DailyLivesClaimed") s.claims++;
  else if (e.name === "LivesBought") s.buys++;
  else if (e.name === "LivesGranted") s.grants++;
  else if (e.name === "LivesAwarded") s.awards++;
  else if (e.name === "GameStarted") s.started.set(e.a.gameId.toString(), e.t);
  else if (e.name === "ScoreSubmitted") s.submitted.add(e.a.gameId.toString());
}
const wallets = [...W.values()];
for (const s of wallets) {
  const code = await retry(() => p.getCode(s.addr));
  s.eip7702 = code.startsWith("0xef0100"); // a plain EOA that delegates to a contract (not a deployed smart account)
  s.isContract = code !== "0x" && !s.eip7702;   // deployed smart account (Coinbase Smart Wallet, CDP, ...)
}
const orphan = (s) => [...s.started].filter(([id]) => !s.submitted.has(id)).map(([id, t]) => ({ gameId: id, at: new Date(t * 1000).toISOString() }));

const iso = (t) => (t ? new Date(t * 1000).toISOString() : null);
const sinceWallets = wallets.filter((s) => s.inWindow > 0);
const report = {
  contract: LB, rpc: RPC.replace(/\/\/([^/]*@)?/, "//"), scannedBlocks: [start, head], scannedAt: new Date().toISOString(), windowStart: new Date(SINCE * 1000).toISOString(),
  totals: Object.fromEntries(["GameStarted", "ScoreSubmitted", "LivesBought", "DailyLivesClaimed", "LivesGranted", "LivesAwarded"].map((n) => [n, events.filter((e) => e.name === n).length])),
  wallets: wallets.length,
  smartAccountWallets: wallets.filter((s) => s.isContract).length,
  eip7702Wallets: wallets.filter((s) => s.eip7702).length,
  inWindow: { wallets: sinceWallets.length, smartAccounts: sinceWallets.filter((s) => s.isContract).length, newWallets: sinceWallets.filter((s) => s.first >= SINCE).length,
    newSmartAccounts: sinceWallets.filter((s) => s.first >= SINCE && s.isContract).length },
  // Spent a life (startGame landed) but no score was ever recorded for that game.
  gamesStartedNoScore: wallets.flatMap((s) => orphan(s).map((o) => ({ wallet: s.addr, smartAccount: s.isContract, eip7702: s.eip7702, ...o }))),
};
report.gamesStartedNoScoreInWindow = report.gamesStartedNoScore.filter((g) => Date.parse(g.at) / 1000 >= SINCE);
report.candidates = { // wallets worth a free life: spent a life in the window with no score recorded
  wallets: [...new Set(report.gamesStartedNoScoreInWindow.map((g) => g.wallet))],
};
const nowSec = Math.floor(Date.now() / 1000);
report.contractState = { owner: await lb.owner(), dailyLives: String(await lb.dailyLives()), paused: await lb.paused(), blockTime: iso(nowSec) };
if (args.json) writeFileSync(args.json, JSON.stringify(report, null, 2));
console.log(JSON.stringify({ ...report, gamesStartedNoScore: `${report.gamesStartedNoScore.length} (all time)`, gamesStartedNoScoreInWindow: report.gamesStartedNoScoreInWindow }, null, 2));
