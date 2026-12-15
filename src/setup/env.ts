import {readFile,writeFile,chmod,unlink} from 'node:fs/promises';
import {join} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {assertNoSymlinks} from '../install/engine.js';
import {parse} from 'dotenv';
import type {SetupConfig} from './config.js';
const exec=promisify(execFile);

export interface EnvVariable {name:string;description:string}
export interface EnvPlan {
  variables:EnvVariable[];
  /** Variables that will be appended to .env (existing keys are never touched). */
  add:string[];
  envFile:'create'|'append'|'ok';
  envrc:'create'|'ok';
  direnv?:'planned'|'authorized'|'unavailable'|'custom'|'failed';
  gitignore:'create'|'append'|'ok';
}

/** Variables a configuration needs in the runtime environment. Values are never generated. */
export function requiredEnv(config:Pick<SetupConfig,'mcps'|'decisionSupport'>):EnvVariable[] {
  const variables:EnvVariable[]=[];
  if (config.mcps.includes('github')) variables.push({name:'GITHUB_TOKEN',description:'GitHub MCP: personal access token'});
  // JEV needs its key whenever decision support is on: through the MCP server, or the CLI on Pi and in scripts.
  if (config.decisionSupport.mode!=='off') variables.push({name:config.decisionSupport.apiKeyEnv,description:'JEV decision support: TypeSafe API key'});
  return variables;
}

async function optional(root:string,path:string):Promise<string|undefined> {
  await assertNoSymlinks(root,path);
  try {return await readFile(join(root,path),'utf8');} catch(e) {if ((e as NodeJS.ErrnoException).code==='ENOENT') return; throw e;}
}

export function definedKeys(content:string|undefined):Map<string,boolean> {
  return new Map(Object.entries(parse(content ?? '')).map(([name,value])=>[name,Boolean(value.trim())]));
}

const standardEnvrc='dotenv_if_exists .env\n';
const ignoresEnv=(content:string)=>content.split(/\r?\n/).some(line=>['.env','/.env','.env*','/.env*'].includes(line.trim()));

interface Prepared {plan:EnvPlan;env?:string;gitignore?:string}
async function prepare(root:string,config:Pick<SetupConfig,'mcps'|'decisionSupport'>):Promise<Prepared> {
  const variables=requiredEnv(config);
  if (!variables.length) return {plan:{variables,add:[],envFile:'ok',envrc:'ok',gitignore:'ok'}};
  const env=await optional(root,'.env'),gitignore=await optional(root,'.gitignore');
  const present=definedKeys(env);
  const missing=variables.filter(v=>!present.has(v.name));
  const block=missing.map(v=>`# ${v.description}\n${v.name}=`).join('\n');
  const nextEnv=missing.length?(env===undefined?`# Secrets for agents-cli integrations. Never commit this file.\n${block}\n`:`${env}${env.endsWith('\n')||env===''?'':'\n'}\n# agents-cli\n${block}\n`):undefined;
  const nextIgnore=gitignore===undefined?'.env\n':ignoresEnv(gitignore)?undefined:`${gitignore}${gitignore.endsWith('\n')?'':'\n'}.env\n`;
  return {
    plan:{variables,add:missing.map(v=>v.name),envFile:!missing.length?'ok':env===undefined?'create':'append',envrc:'ok',gitignore:nextIgnore===undefined?'ok':gitignore===undefined?'create':'append'},
    env:nextEnv,gitignore:nextIgnore,
  };
}

export async function planEnv(root:string,config:Pick<SetupConfig,'mcps'|'decisionSupport'>,useDirenv=false):Promise<EnvPlan> {
  const {plan}=await prepare(root,config);
  return useDirenv?await configureDirenv(root,plan,true):plan;
}

/**
 * Writes environment files outside the managed-file lock: secrets must not be
 * hashed into the lockfile or copied into backups. Existing keys and values are preserved.
 */
export async function applyEnv(root:string,config:Pick<SetupConfig,'mcps'|'decisionSupport'>,useDirenv=false):Promise<EnvPlan> {
  const prepared=await prepare(root,config);
  if (prepared.env!==undefined) {
    const existed=prepared.plan.envFile==='append';
    await writeFile(join(root,'.env'),prepared.env,{encoding:'utf8',mode:0o600});
    if (!existed) await chmod(join(root,'.env'),0o600);
  }
  if (prepared.gitignore!==undefined) await writeFile(join(root,'.gitignore'),prepared.gitignore,'utf8');
  return useDirenv?await configureDirenv(root,prepared.plan,false):prepared.plan;
}

async function configureDirenv(root:string,plan:EnvPlan,dryRun:boolean):Promise<EnvPlan> {
  let current:string|undefined;
  try {current=await optional(root,'.envrc');} catch {return {...plan,direnv:'custom'};}
  if (current!==undefined && current.trim()!==standardEnvrc.trim()) return {...plan,direnv:'custom'};
  if (!plan.variables.length && current===undefined) return plan;
  if (dryRun) return {...plan,envrc:current===undefined?'create':'ok',direnv:'planned'};
  try {await exec('direnv',['version'],{cwd:root,timeout:5000});} catch {return {...plan,direnv:'unavailable'};}
  let created=false;
  const path=join(root,'.envrc');
  try {
    if (current===undefined) {
      await writeFile(path,standardEnvrc,{encoding:'utf8',flag:'wx'});
      created=true;
    }
    if ((await optional(root,'.envrc'))?.trim()!==standardEnvrc.trim()) return {...plan,direnv:'custom'};
    await exec('direnv',['allow','.envrc'],{cwd:root,timeout:5000});
    return {...plan,envrc:created?'create':'ok',direnv:'authorized'};
  } catch {
    if (created && await optional(root,'.envrc').catch(()=>undefined)===standardEnvrc) {
      await unlink(path).catch(()=>{});
    }
    return {...plan,direnv:'failed'};
  }
}

/** Load only the requested keys. An explicitly exported value takes precedence. */
export async function integrationEnv(root:string,names:readonly string[],env:NodeJS.ProcessEnv=process.env):Promise<NodeJS.ProcessEnv> {
  const missing=names.filter(name=>env[name]===undefined);
  if (!missing.length) return env;
  const values=parse(await optional(root,'.env') ?? '');
  const selected=missing.filter(name=>Object.hasOwn(values,name)).map(name=>[name,values[name]]);
  return {...env,...Object.fromEntries(selected)};
}
export async function commandAvailable(command:string):Promise<boolean> {
  try {await exec('sh',['-c',`command -v ${command}`],{timeout:5000});return true;} catch {return false;}
}

/** Reports whether each required variable is available, without reading or printing values. */
export async function envStatus(root:string,config:Pick<SetupConfig,'mcps'|'decisionSupport'>,env:NodeJS.ProcessEnv=process.env) {
  const keys=definedKeys(await optional(root,'.env'));
  return requiredEnv(config).map(v=>({...v,inEnvironment:Boolean(env[v.name]),inFile:env[v.name]===undefined&&keys.get(v.name)===true,declared:keys.has(v.name)}));
}
