import {spawn} from 'node:child_process';
import type {Diagnostic} from '../doctor.js';
import type {SetupConfig} from './config.js';

export type Runner=(command:string,args:string[],interactive:boolean)=>Promise<boolean>;

// Only interactive vendor commands inherit the terminal. Probes never print account details.
export const runTool:Runner=(command,args,interactive)=>new Promise(resolve=>{
  const child=spawn(command,args,{
    stdio:interactive?'inherit':'ignore',
    env:{...process.env,AWS_PAGER:'',AWS_CLI_AUTO_PROMPT:'off'},
    timeout:interactive?0:12000,
  });
  child.once('error',()=>resolve(false));
  child.once('close',code=>resolve(code===0));
});

type Ask=(message:string)=>Promise<boolean>;
type Tool='gh'|'aws'|'direnv';
const packages={gh:'gh',aws:'awscli',direnv:'direnv'};
export async function ensureTool(tool:Tool,ask:Ask,run:Runner) {
  const installed=()=>run(tool,[tool==='direnv'?'version':'--version'],false);
  if (await installed()) return true;
  const pkg=packages[tool];
  return await run('brew',['--version'],false)
    && await ask(`Install ${tool} with brew install ${pkg}?`)
    && await run('brew',['install',pkg],true)
    && await installed();
}

export async function integrationChecks(config:SetupConfig,ask?:Ask,run:Runner=runTool):Promise<Diagnostic[]> {
  const checks:Diagnostic[]=[];
  async function check(tool:'gh'|'aws',label:string,probe:string[],login:string[]) {
    const name=`cli:${tool}`;
    const present=ask?await ensureTool(tool,ask,run):await run(tool,['--version'],false);
    if (!present) {
      checks.push({name,status:'warn',message:`Install ${label} (brew install ${packages[tool]} on macOS), then rerun agents-cli setup.`});
      return;
    }
    let ready=await run(tool,probe,false);
    if (!ready && ask) {
      if (tool==='aws' && !await run('aws',['configure','get','sso_session'],false)
        && !await run('aws',['configure','get','sso_start_url'],false)) {
        const profile=process.env.AWS_PROFILE || process.env.AWS_DEFAULT_PROFILE || 'default';
        if (await ask('Configure AWS SSO for the active profile (default if unset)? This may update ~/.aws/config.')) {
          if (await run('aws',['configure','sso','--profile',profile],true)) ready=await run(tool,probe,false);
        }
      }
      if (!ready && await ask(`Sign in with ${tool} ${login.join(' ')}?`)) {
        if (await run(tool,login,true)) ready=await run(tool,probe,false);
      }
    }
    checks.push({name,status:ready?'pass':'warn',message:ready?`${label} authenticated.`:
      `${label} access pending. Run ${tool} ${login.join(' ')}${tool==='aws'?' for an SSO profile or check AWS_PROFILE':''}.`});
  }
  if (config.mcps.includes('github')) await check('gh','GitHub CLI',['auth','status','--active','--hostname','github.com'],['auth','login','--hostname','github.com','--web']);
  if (config.agents.includes('aws-specialist')) await check('aws','AWS CLI',['sts','get-caller-identity'],['sso','login']);
  return checks;
}
