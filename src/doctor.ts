import { access, readFile } from "node:fs/promises";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Platform } from "./contract.js";
import { LOCKFILE } from "./install/engine.js";
import {resolveConfig,type Manifest} from './setup/config.js';
import {prepareMcp} from './setup/mcp.js';
import {integrationChecks} from './setup/tools.js';
import {envStatus,commandAvailable} from './setup/env.js';
import {HOOKS_STATE_PATH} from './setup/hooks.js';
import {createStyle,type Style} from './setup/ui.js';

const execFileAsync = promisify(execFile);

export type DiagnosticStatus = "pass" | "warn" | "fail";
export interface Diagnostic { name: string; status: DiagnosticStatus; message: string; }
export interface DoctorReport { ok: boolean; checks: Diagnostic[]; }

export interface DoctorOptions { checkSessions?: boolean; root: string; catalogRoot: string; env?: NodeJS.ProcessEnv; nodeVersion?: string; dockerAvailable?: boolean; }

export async function runDoctor(options: DoctorOptions): Promise<DoctorReport> {
  const checks: Diagnostic[] = [];
  const nodeVersion = options.nodeVersion ?? process.versions.node;
  checks.push(major(nodeVersion) >= 20
    ? { name: "node", status: "pass", message: `Node.js ${nodeVersion} satisfies >=20.` }
    : { name: "node", status: "fail", message: `Node.js ${nodeVersion} is unsupported; install Node.js >=20.` });

  checks.push(await readable("catalog", join(options.catalogRoot, "manifest.json"), "Catalog manifest is available.", "Catalog manifest is missing or unreadable; reinstall agents-cli or set AGENTS_CLI_CATALOG_ROOT."));
  checks.push(await lockfileCheck(options.root));
  checks.push(await platformCheck(options.root));
  checks.push(await dockerCheck(options.env ?? process.env, options.dockerAvailable));
  checks.push(identityCheck(options.env ?? process.env));
  checks.push(...await setupChecks(options));
  return { ok: checks.every((check) => check.status !== "fail"), checks };
}

async function setupChecks(options:DoctorOptions):Promise<Diagnostic[]> {
  let raw:string;
  try {raw=await readFile(join(options.root,'agents-cli.config.json'),'utf8');} catch(e) {if ((e as NodeJS.ErrnoException).code==='ENOENT') return [];return [{name:'setup',status:'fail',message:'Setup configuration cannot be read.'}];}
  try {
    const manifest=JSON.parse(await readFile(join(options.catalogRoot,'manifest.json'),'utf8')) as Manifest;
    const config=resolveConfig(JSON.parse(raw),manifest),checks:Diagnostic[]=[{name:'setup',status:'pass',message:`${config.suite} suite configured for ${config.platforms.join(', ')}; ${config.agents.length} roles selected.`}];
    try {
      const plan={files:[] as {path:string;content:string}[],pending:[] as string[]};
      for (const platform of config.platforms) {const next=await prepareMcp(options.root,{platform,mcps:config.mcps});plan.files.push(...next.files);plan.pending.push(...next.pending);}
      for (const file of plan.files) {
        let current:string|undefined;try {current=await readFile(join(options.root,file.path),'utf8');} catch { /* Report configuration absent. */ }
        checks.push({name:`mcp-config:${file.path}`,status:current===file.content?'pass':'warn',message:current===file.content?'Selected MCP configuration is present.':'MCP configuration is missing or differs; preview setup before applying.'});
      }
      for (const message of new Set(plan.pending)) {
        // Credentials have their own checks below. Do not request keys already supplied.
        if (/^(github|jev): .*functional tool call NOT VERIFIED/.test(message)) continue;
        checks.push({name:'mcp-runtime',status:'warn',message});
      }
    } catch {checks.push({name:'mcp-config',status:'fail',message:'MCP configuration conflicts with managed ownership; preserve local edits and preview setup.'});}
    if (options.checkSessions) checks.push(...await integrationChecks(config));
    const variables=await envStatus(options.root,config,options.env??process.env);
    for (const v of variables) {
      const ok=v.inEnvironment||v.inFile;
      const launch=v.name==='GITHUB_TOKEN'&&config.mcps.includes('github')?' Start the runtime with agents-cli env -- <runtime> or export it.':'';
      checks.push({name:`env:${v.name}`,status:ok?'pass':'warn',message:v.inEnvironment?`${v.name} is set in the environment (${v.description}).`:v.inFile?`${v.name} has a value in .env.${launch}`:`${v.name} is empty or missing; fill it in .env (${v.description}).`});
    }
    if (config.platforms.includes('claude') && config.hooks.engram) {
      let installed=true;
      try {await access(join(options.root,HOOKS_STATE_PATH));} catch {installed=false;}
      const cli=await commandAvailable('agents-cli');
      checks.push({name:'hooks',status:installed&&cli?'pass':'warn',message:!installed?'Engram hooks are not installed; run agents-cli update.':cli?'Claude Code hooks enforce the Engram session summary.':'The Engram Stop hook needs `agents-cli` on your PATH (npm i -g @matiasnjacob/agents-cli); until then it cannot run.'});
    }
    if (config.decisionSupport.mode!=='off') {
      const credential=variables.find(v=>v.name===config.decisionSupport.apiKeyEnv);
      const available=credential?.inEnvironment||credential?.inFile;
      checks.push({name:'jev-credentials',status:available?'pass':'warn',message:available?'Configured JEV credential variable is present; authentication NOT VERIFIED.':`Set ${config.decisionSupport.apiKeyEnv} in .env or in the runtime environment.`});
      checks.push({name:'jev-runtime',status:'warn',message:`JEV ${config.decisionSupport.mode} configured; live evaluation NOT VERIFIED. Run an explicit decision or dataset evaluation to check the API.`});
    }
    return checks;
  } catch {return [{name:'setup',status:'fail',message:'Malformed setup configuration or unavailable catalog; validate agents-cli.config.json.'}];}
}

function major(version: string): number {
  const value = Number.parseInt(version.split(".")[0] ?? "0", 10);
  return Number.isFinite(value) ? value : 0;
}

async function readable(name: string, file: string, pass: string, fail: string): Promise<Diagnostic> {
  try { await access(file); return { name, status: "pass", message: pass }; }
  catch { return { name, status: "fail", message: fail }; }
}

async function lockfileCheck(root: string): Promise<Diagnostic> {
  try {
    const lock = JSON.parse(await readFile(join(root, LOCKFILE), "utf8")) as { schemaVersion?: number; files?: unknown };
    if (lock.schemaVersion !== 1 || !lock.files || typeof lock.files !== "object") throw new Error("invalid shape");
    return { name: "lockfile", status: "pass", message: "Managed-file hashes are readable." };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { name: "lockfile", status: "warn", message: "No installation lockfile found; run init first." };
    return { name: "lockfile", status: "fail", message: "The installation lockfile is malformed; restore it or rerun init after preserving local edits." };
  }
}

async function platformCheck(root: string): Promise<Diagnostic> {
  for (const platform of ["codex", "opencode", "claude", "pi"] as Platform[]) {
    const file = platform === "codex" ? ".codex/agents/manifest.json" : `.${platform}/agents/manifest.json`;
    try {
      const manifest = JSON.parse(await readFile(join(root, file), "utf8")) as { platform?: string; agents?: unknown[] };
      if (manifest.platform !== platform || !Array.isArray(manifest.agents)) throw new Error("invalid manifest");
      return { name: "platform", status: "pass", message: `${platform} configuration found with ${manifest.agents.length} agents.` };
    } catch { /* Try the next supported platform. */ }
  }
  return { name: "platform", status: "fail", message: "No supported platform manifest found; run init with --platform codex, opencode, claude, or pi." };
}

async function dockerCheck(env: NodeJS.ProcessEnv, dockerAvailable?: boolean): Promise<Diagnostic> {
  if (!env.AGENTS_CLI_MCP_PROFILE) return { name: "mcp", status: "warn", message: "MCP profile is not declared; set AGENTS_CLI_MCP_PROFILE to document the intended Docker MCP profile. Connectivity was not tested." };
  if (dockerAvailable === true) return { name: "mcp", status: "pass", message: `Docker MCP profile '${env.AGENTS_CLI_MCP_PROFILE}' is declared and Docker is reachable; server/tool connectivity still requires an explicit MCP call.` };
  if (dockerAvailable === false) return { name: "mcp", status: "fail", message: `Docker is unavailable for MCP profile '${env.AGENTS_CLI_MCP_PROFILE}'; start Docker Desktop and retry.` };
  try {
    await execFileAsync("docker", ["info", "--format", "{{.ServerVersion}}"]);
    return { name: "mcp", status: "pass", message: `Docker MCP profile '${env.AGENTS_CLI_MCP_PROFILE}' is declared and Docker is reachable; server/tool connectivity still requires an explicit MCP call.` };
  } catch { return { name: "mcp", status: "fail", message: `Docker is unavailable for MCP profile '${env.AGENTS_CLI_MCP_PROFILE}'; start Docker Desktop and retry.` }; }
}

function identityCheck(env: NodeJS.ProcessEnv): Diagnostic {
  if (!env.AGENTS_CLI_ACTOR) return { name: "identity", status: "warn", message: "No external actor alias is declared; doctor does not authenticate or print credentials." };
  return { name: "identity", status: "pass", message: `External actor alias '${env.AGENTS_CLI_ACTOR}' is declared; credential validity is not inferred.` };
}

const optionalChecks=new Set(['mcp','identity']);

/** Human-readable report; secrets are never part of a diagnostic. */
export function formatDoctorReport(report:DoctorReport,style:Style=createStyle(false)):string {
  const lines=[style.heading('agents-cli doctor')];
  const optional:Diagnostic[]=[];
  for (const check of report.checks) {
    if (check.status==='warn' && optionalChecks.has(check.name)) {optional.push(check);continue;}
    const text=`${check.name}: ${check.message}`;
    lines.push(check.status==='pass'?style.ok(text):check.status==='warn'?style.warn(text):style.fail(text));
  }
  const failed=report.checks.filter(c=>c.status==='fail').length,warned=report.checks.filter(c=>c.status==='warn'&&!optionalChecks.has(c.name)).length;
  const pending=report.checks.filter(c=>c.status==='warn' && /^(env|cli):/.test(c.name));
  lines.push('');
  if (!report.ok) lines.push(style.fail(`Unhealthy: ${failed} check(s) failed, ${warned} warning(s).`));
  else if (pending.length) lines.push(style.warn(`Setup pending · ${pending.map(c=>c.name.slice(4)).join(', ')}. Resolve the items above and rerun agents-cli doctor.`));
  else lines.push(style.ok(`Local checks passed · ${warned} warning(s). Remote MCP access is unverified.`));
  if (optional.length) lines.push(style.dim(`  Optional, not configured: ${optional.map(c=>c.name).join(', ')} (see docs/setup.md).`));
  lines.push(style.dim('  Use `agents-cli doctor --json` for machine-readable output.'));
  return lines.join('\n');
}
