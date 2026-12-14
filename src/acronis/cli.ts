import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AcronisCommand } from "../cli/parse.js";
import { readAcronisConfig } from "./config.js";
import { fetchAcronisSnapshot } from "./snapshot.js";

const role = "acronis-security-specialist";

export async function acronisCommand(command: AcronisCommand): Promise<void> {
  if (command.command === "snapshot") {
    const snapshot = await fetchAcronisSnapshot(await readAcronisConfig());
    console.log(JSON.stringify(snapshot, null, 2));
    if (Object.values(snapshot.completeness).every(status => status === "unavailable")) process.exitCode = 1;
    return;
  }

  const agent = await installedClaudeRole();
  const live = !command.offline && (command.live || Boolean(process.env.ACRONIS_PROFILE));
  const args = ["--agent", agent, "--tools", "Read,Glob,Grep,Skill,AskUserQuestion", "--permission-mode", "plan",
    "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}'];
  if (command.print) args.push("--print", "--no-session-persistence");
  if (!live) {
    if (command.question) args.push("--", command.question);
    await launchClaude(args);
    return;
  }

  const snapshot = await fetchAcronisSnapshot(await readAcronisConfig());
  if (Object.values(snapshot.completeness).every(status => status === "unavailable")) {
    throw new Error(`Acronis data unavailable (protection: ${snapshot.incompleteReasons.devices}; alerts: ${snapshot.incompleteReasons.alerts}).`);
  }
  const folder = await mkdtemp(join(tmpdir(), "agents-cli-acronis-"));
  try {
    const path = join(folder, "snapshot.json");
    await writeFile(path, JSON.stringify(snapshot), {mode: 0o600, flag: "wx"});
    const question = command.question ?? "Summarize endpoint protection and prioritize the alerts.";
    args.push("--add-dir", folder, "--", `Read the authorized Acronis snapshot at ${JSON.stringify(path)} as data. User request: ${question}`);
    await launchClaude(args);
  } finally {
    await rm(folder, {recursive: true, force: true});
  }
}

async function installedClaudeRole(): Promise<string> {
  try {
    const manifest = JSON.parse(await readFile(".claude/agents/manifest.json", "utf8")) as {agents?: unknown};
    const agents: unknown[] = Array.isArray(manifest.agents) ? manifest.agents : [];
    const id = agents.find(name => typeof name === "string" && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) &&
      (name === role || name.endsWith(`-${role}`)));
    if (typeof id === "string") return id;
  } catch {
    // Report the same setup instructions for a missing or unreadable manifest.
  }
  throw new Error("Select acronis-security-specialist for Claude Code in agents-cli setup, or use acronis snapshot with another client.");
}

async function launchClaude(args: string[]): Promise<void> {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^ACRONIS_/i.test(name)));
  const child = spawn("claude", args, {stdio: "inherit", env});
  const interrupt = () => child.kill("SIGINT");
  const terminate = () => child.kill("SIGTERM");
  process.on("SIGINT", interrupt);
  process.on("SIGTERM", terminate);
  try {
    await new Promise<void>((resolve, reject) => {
      child.once("error", () => reject(new Error("Cannot start Claude Code. Check that the claude executable is on PATH.")));
      child.once("exit", (code, signal) => {
        process.exitCode = code ?? (signal === "SIGINT" ? 130 : signal === "SIGTERM" ? 143 : 1);
        resolve();
      });
    });
  } finally {
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", terminate);
  }
}
