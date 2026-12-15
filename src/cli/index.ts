#!/usr/bin/env node

import { parseCommandArgs, usage } from "./parse.js";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { renderCodex } from "../adapters/codex/render.js";
import { renderOpenCode } from "../adapters/opencode/render.js";
import { renderClaude } from "../adapters/claude/render.js";
import { renderPi } from "../adapters/pi/render.js";
import type { Platform } from "../contract.js";
import { applyInstall } from "../install/engine.js";
import { listSkills, readCatalog, renderSkillFiles } from "../catalog/skills.js";
import { runDoctor, formatDoctorReport } from "../doctor.js";
import { readFile, writeFile } from "node:fs/promises";
import { basename } from "node:path";
import {setupCommand,executeSetup,readSetupConfig,isHumanSetup} from '../setup/command.js';
import {suites,resolveConfig,type Manifest} from '../setup/config.js';
import {mcpCatalog} from '../setup/mcp.js';
import {createStyle} from '../setup/ui.js';
import {resolveExternalSkill,resolveRevision} from '../setup/external.js';
import {checkSetup,formatDrift,externalStatuses} from '../setup/lifecycle.js';
import {lintCatalog,formatLint} from '../catalog/lint.js';
import {runEngramStopHook} from '../hooks/engram-stop.js';
import {importExisting,formatImport} from '../setup/import.js';
import {uninstall,formatUninstall,revert,formatRevert,listBackups} from '../setup/uninstall.js';
import {confirm,isCancel} from '@clack/prompts';
import {buildMap,formatMap,renderMermaid,renderDot} from '../setup/map.js';
import {decisionCommand} from '../decision/cli.js';
import {acronisCommand} from '../acronis/cli.js';
import {spawn} from 'node:child_process';
import {integrationEnv} from '../setup/env.js';

const result = parseCommandArgs(process.argv.slice(2));

if (result.kind === "help") {
  console.log(usage());
  process.exit(0);
}

if (result.kind === "error") {
  console.error(`Error: ${result.message}`);
  console.error(usage());
  process.exit(2);
}

try {
  const catalogRoot = process.env.AGENTS_CLI_CATALOG_ROOT ?? join(dirname(fileURLToPath(import.meta.url)), "../../catalog");
  if (result.kind === "version") {
    const packageInfo = JSON.parse(await readFile(join(dirname(fileURLToPath(import.meta.url)), "../../package.json"), "utf8")) as { version: string };
    console.log(packageInfo.version);
  }
  else if (result.kind === 'setup') {
    const report = await setupCommand(process.cwd(),catalogRoot,result);
    if (!isHumanSetup(result)) console.log(JSON.stringify(report,null,2));
  }
  else if (result.kind === 'decision') await decisionCommand(result);
  else if (result.kind === 'acronis') await acronisCommand(result);
  else if (result.kind === 'env') {
    const root=process.cwd();
    const config=await readSetupConfig(root,catalogRoot);
    const env=await integrationEnv(root,config?.mcps.includes('github')?['GITHUB_TOKEN']:[]);
    await new Promise<void>((resolve,reject)=>{
      const child=spawn(result.command,result.args,{stdio:'inherit',env});
      child.once('error',reject);
      child.once('exit',(code,signal)=>{process.exitCode=code??(signal==='SIGINT'?130:signal==='SIGTERM'?143:1);resolve();});
    });
  }
  else if (result.kind === 'suites-list') console.log(JSON.stringify(suites,null,2));
  else if (result.kind === 'mcp-list') console.log(JSON.stringify(mcpCatalog.map(m=>({...m,supported:m.platforms.includes(result.platform)})),null,2));
  else if (result.kind === "validate") console.log(JSON.stringify(result.config, null, 2));
  else if (result.kind === "skills-list") console.log(JSON.stringify(listSkills(await readCatalog(catalogRoot)), null, 2));
  else if (result.kind === "skills-add-external") await addExternalSkill(result, catalogRoot);
  else if (result.kind === "skills-update") await updateExternalSkills(result.id, result.dryRun, result.yes, catalogRoot);
  else if (result.kind === "skills-add") await addSkill(result.platform,result.skill,result.dryRun,catalogRoot);
  else if (result.kind === "init") await initAsSetup(result.config, catalogRoot);
  else if (result.kind === "doctor") {
    const report = await runDoctor({ root: process.cwd(), catalogRoot, checkSessions:true });
    console.log(result.json || !process.stdout.isTTY ? JSON.stringify(report, null, 2) : formatDoctorReport(report, createStyle()));
    if (!report.ok) process.exitCode = 1;
  } else if (result.kind === "uninstall" || result.kind === "revert") {
    const root = process.cwd();
    const human = !result.json && Boolean(process.stdout.isTTY);
    if (result.kind === "revert" && result.list) {
      const backups = (await listBackups(root)).map((backup) => ({ id: backup.id, files: backup.files.length }));
      console.log(human ? (backups.map((backup) => `${backup.id}  ${backup.files} file(s)`).join("\n") || "No backups.") : JSON.stringify(backups, null, 2));
    } else {
      if (!result.dryRun && !result.yes) {
        if (!process.stdin.isTTY) throw new Error(`${result.kind} changes files; use --yes to apply or --dry-run to preview.`);
        const answer = await confirm({ message: result.kind === "uninstall" ? "Remove the files and MCP entries installed by agents-cli? (edited files are kept; backups are saved)" : "Restore files from the backup? (current contents are backed up first)", initialValue: false });
        if (isCancel(answer) || !answer) throw new Error(`${result.kind} cancelled; no files changed.`);
      }
      const report = result.kind === "uninstall" ? await uninstall(root, { dryRun: result.dryRun }) : await revert(root, { id: result.id, dryRun: result.dryRun });
      const text = result.kind === "uninstall" ? formatUninstall(report as Awaited<ReturnType<typeof uninstall>>, createStyle()) : formatRevert(report as Awaited<ReturnType<typeof revert>>, createStyle());
      console.log(human ? text : JSON.stringify(report, null, 2));
    }
  } else if (result.kind === "lint") {
    const findings = await lintCatalog(catalogRoot);
    console.log(result.json || !process.stdout.isTTY ? JSON.stringify({ ok: !findings.length, findings }, null, 2) : formatLint(findings));
    if (findings.length) process.exitCode = 1;
  } else if (result.kind === "hook") {
    let stdin = "";
    for await (const chunk of process.stdin) stdin += chunk;
    console.log(await runEngramStopHook(stdin));
  } else if (result.kind === "import") {
    const report = await importExisting(process.cwd(), catalogRoot, { dryRun: result.dryRun });
    console.log(result.json || !process.stdout.isTTY ? JSON.stringify(report, null, 2) : formatImport(report, createStyle()));
  } else if (result.kind === "map") {
    const map = await buildMap(process.cwd(), catalogRoot, result.platform);
    if (result.format === "mermaid") console.log(renderMermaid(map));
    else if (result.format === "dot") console.log(renderDot(map));
    else if (result.format === "json" || !process.stdout.isTTY && result.format === "text") console.log(JSON.stringify(map, null, 2));
    else console.log(formatMap(map, createStyle()));
  } else if (result.kind === "check") {
    const drift = await checkSetup(process.cwd(), catalogRoot);
    console.log(result.json || !process.stdout.isTTY ? JSON.stringify(drift, null, 2) : formatDrift(drift, createStyle()));
    if (!drift.upToDate) process.exitCode = 1;
  } else if (result.kind === "update") {
    if (result.dryRun) await update(catalogRoot);
    else {
      const root = process.cwd();
      if (!await readSetupConfig(root, catalogRoot)) throw new Error("update needs agents-cli.config.json (run setup first) or --dry-run.");
      const drift = await checkSetup(root, catalogRoot);
      if (drift.upToDate) console.log(result.yes || !process.stdout.isTTY ? JSON.stringify(drift, null, 2) : formatDrift(drift, createStyle()));
      else {
        const options = { config: "agents-cli.config.json", yes: result.yes, dryRun: false, maintenance:true };
        const report = await setupCommand(root, catalogRoot, options);
        if (!isHumanSetup(options)) console.log(JSON.stringify(report, null, 2));
      }
    }
  }
} catch (error) {
  console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}

async function update(catalogRoot: string): Promise<void> {
  const root = process.cwd();
  const configured=await readSetupConfig(root,catalogRoot);
  if (configured) { console.log(JSON.stringify({ platform: configured.platforms[0], ...await executeSetup(root,catalogRoot,configured,true) },null,2)); return; }
  const installed = await detectPlatform(root);
  if (!installed) throw new Error("No platform manifest found; run init before update --dry-run.");
  await installLegacy({ root, catalogRoot, platform: installed.platform, installed, dryRun: true });
}

interface LegacyPlatform {
  platform: Platform;
  skills: string[];
  agents: string[];
}

async function detectPlatform(root: string): Promise<LegacyPlatform | undefined> {
  const installed: LegacyPlatform[] = [];
  for (const platform of ["codex", "opencode", "claude", "pi"] as const) {
    const file = platform === "codex" ? ".codex/agents/manifest.json" : `.${platform}/agents/manifest.json`;
    try {
      const value = JSON.parse(await readFile(join(root, file), "utf8")) as { platform?: string; skills?: unknown; agents?: unknown };
      if (value.platform !== platform || !Array.isArray(value.skills) || !value.skills.every((skill) => typeof skill === "string")) continue;
      const agents = Array.isArray(value.agents) && value.agents.every(id => typeof id === "string" && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id))
        ? value.agents : suites.complete;
      installed.push({ platform, skills: value.skills, agents });
    } catch { /* Try the next platform. */ }
  }
  if (installed.length>1) throw new Error('Multiple platform installations found; use setup --config with an explicit platform.');
  return installed[0];
}

async function addSkill(platform:Platform,skill:string,dryRun:boolean,catalogRoot:string) {
  const root = process.cwd();
  const configured=await readSetupConfig(root,catalogRoot);
  if (configured) {
    if (!configured.platforms.includes(platform)) throw new Error('Skill platform differs from configured setup.');
    const skills=configured.skills.some(s=>typeof s==='string'?s===skill:s.id===skill)?configured.skills:[...configured.skills,skill];
    const config=resolveConfig({...configured,skills},await readCatalog(catalogRoot) as Manifest);
    console.log(JSON.stringify(await executeSetup(root,catalogRoot,config,dryRun),null,2));return;
  }
  const installed=await detectPlatform(root);
  if (installed && installed.platform!==platform) throw new Error('Skill platform differs from installed platform.');
  await installLegacy({ root, catalogRoot, platform, installed, dryRun, skill });
}

async function installLegacy({ root, catalogRoot, platform, installed, dryRun, skill }: {
  root: string; catalogRoot: string; platform: Platform; installed?: LegacyPlatform; dryRun: boolean; skill?: string;
}): Promise<void> {
  const manifest = await readCatalog(catalogRoot) as Manifest;
  const skills = [...new Set([...(installed?.skills ?? []), ...(skill ? [skill] : [])])];
  // Keep references to existing external skills. Only catalog skills can be regenerated here.
  const catalogSkills = new Set(manifest.skills.map(entry => entry.id));
  const skillFiles = await renderSkillFiles(catalogRoot, manifest, skills.filter(id => id === skill || catalogSkills.has(id)), platform);
  const render = { codex: renderCodex, opencode: renderOpenCode, claude: renderClaude, pi: renderPi }[platform];
  const adapterFiles = installed
    ? await render({ catalogRoot, selectedSkills: skills, ...legacyAgentSelection(installed.agents, manifest) })
    : [];
  const plan = await applyInstall({ root, catalogVersion: manifest.catalogVersion, files: [...adapterFiles, ...skillFiles], dryRun });
  console.log(JSON.stringify({ platform, ...(skill ? { tracker: "none" } : {}), dryRun, creates: plan.creates.map(({ path }) => path), updates: plan.updates.map(({ path }) => path), unchanged: plan.unchanged, conflicts: plan.conflicts }, null, 2));
  if (plan.conflicts.length) process.exitCode = 1;
}

function legacyAgentSelection(agents: string[], manifest: Manifest) {
  const knownAgents = new Set(manifest.agents.map(agent => agent.id));
  const normalized = agents.map(id => {
    const canonicalId = id.replace(/^global-/, "");
    return knownAgents.has(canonicalId) ? canonicalId : id;
  });
  if (normalized.every(id => knownAgents.has(id))) return { selectedAgents: normalized };

  // Platform manifests record rendered IDs, so a project prefix may be present.
  for (const id of knownAgents) {
    if (!agents[0].endsWith(`-${id}`)) continue;
    const prefix = agents[0].slice(0, -id.length);
    const selectedAgents = agents.map(name => name.slice(prefix.length));
    if (agents.every(name => name.startsWith(prefix)) && selectedAgents.every(name => knownAgents.has(name))) {
      return { selectedAgents, agentPrefix: prefix.slice(0, -1) };
    }
  }
  throw new Error("Cannot recover the recorded agent selection. Run setup --config with an explicit agent selection.");
}

async function readConfigFile(): Promise<{ file: string; original: string; config: { skills?: unknown[]; platforms?: Platform[] } }> {
  const file = join(process.cwd(), "agents-cli.config.json");
  let original: string;
  try { original = await readFile(file, "utf8"); } catch { throw new Error("This command needs agents-cli.config.json; run setup first."); }
  return { file, original, config: JSON.parse(original) };
}

/** Writes an edited config, applies it through the normal setup plan, and restores the original on cancel or conflicts. */
async function applyConfigEdit(file: string, original: string, config: unknown, yes: boolean, catalogRoot: string) {
  await writeFile(file, JSON.stringify(config, null, 2) + "\n", "utf8");
  const options = { config: "agents-cli.config.json", yes, dryRun: false, maintenance:true };
  try {
    const report = await setupCommand(process.cwd(), catalogRoot, options);
    if ((report as { conflicts?: string[] }).conflicts?.length) await writeFile(file, original, "utf8");
    return { report, human: isHumanSetup(options) };
  } catch (error) {
    await writeFile(file, original, "utf8");
    throw error;
  }
}

async function updateExternalSkills(id: string | undefined, dryRun: boolean, yes: boolean, catalogRoot: string) {
  const { file, original, config } = await readConfigFile();
  const statuses = (await externalStatuses(config.skills ?? [], undefined, id));
  if (id && !statuses.length) throw new Error(`No external skill '${id}' in agents-cli.config.json.`);
  const outdated = statuses.filter((status) => status.status === "outdated");
  if (dryRun || !outdated.length) {
    console.log(JSON.stringify({ dryRun, updated: false, externalSkills: statuses }, null, 2));
    return;
  }
  for (const skill of config.skills ?? []) {
    const match = outdated.find((status) => typeof skill !== "string" && (skill as { id: string }).id === status.id);
    if (match) (skill as { revision: string }).revision = match.latest!;
  }
  const { report, human } = await applyConfigEdit(file, original, config, yes, catalogRoot);
  if (!human) console.log(JSON.stringify({ updated: true, externalSkills: outdated, report }, null, 2));
}

async function addExternalSkill(request: { repository: string; path: string; ref?: string; id?: string; dryRun: boolean; yes: boolean }, catalogRoot: string) {
  const { file, original, config } = await readConfigFile();
  const id = (request.id ?? basename(request.path)).toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
  const revision = await resolveRevision(request.repository, request.ref);
  const source = { id, repository: request.repository, revision, path: request.path };
  const platform = config.platforms?.[0] ?? "codex";
  const staged = await resolveExternalSkill(source, platform);
  const summary = { id, repository: request.repository, revision, path: request.path, files: staged.files.length, license: staged.provenance.license.trim().split("\n")[0] };
  const review = `https://github.com/${request.repository}/tree/${revision}/${request.path}`;
  if (request.dryRun) {
    console.log(JSON.stringify({ dryRun: true, added: false, skill: summary, review }, null, 2));
    return;
  }
  config.skills = [...(config.skills ?? []), source];
  const { report, human } = await applyConfigEdit(file, original, config, request.yes, catalogRoot);
  if (human) console.log(`Added ${id} (${summary.files} files, ${summary.license}). Skills are executable instructions: review ${review}`);
  else console.log(JSON.stringify({ dryRun: false, added: true, skill: summary, review, report }, null, 2));
}

/**
 * `init` keeps its flags and JSON summary but runs the setup engine, so it also installs required skills,
 * brainstorming, MCP/env files and records agents-cli.config.json. An existing configuration is extended,
 * never replaced, so a prior setup's suite, prefix and permissions survive.
 */
async function initAsSetup(request: { platform: Platform; tracker: string; skills: string[]; dryRun: boolean }, catalogRoot: string) {
  const root = process.cwd();
  const manifest = await readCatalog(catalogRoot) as Manifest;
  const existing = await readSetupConfig(root, catalogRoot);
  if (existing && existing.tracker !== "none" && existing.tracker !== request.tracker) throw new Error(`init --tracker ${request.tracker} differs from the configured tracker '${existing.tracker}'; edit agents-cli.config.json instead.`);
  const config = existing
    ? resolveConfig({ ...existing, platforms: [...new Set([...existing.platforms, request.platform])], tracker: existing.tracker === "none" ? request.tracker : existing.tracker, skills: [...existing.skills, ...request.skills.filter((id) => !existing.skills.some((skill) => (typeof skill === "string" ? skill : skill.id) === id))] }, manifest)
    : resolveConfig({ schemaVersion: 1, platform: request.platform, suite: "complete", tracker: request.tracker, skills: request.skills }, manifest);
  const report = await executeSetup(root, catalogRoot, config, request.dryRun);
  console.log(JSON.stringify({ platform: request.platform, tracker: request.tracker, dryRun: request.dryRun, creates: report.creates, updates: report.updates, unchanged: report.unchanged, conflicts: report.conflicts }, null, 2));
}
