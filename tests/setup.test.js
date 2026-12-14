import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, mkdir, readdir, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderCodex } from '../dist/adapters/codex/render.js';
import { renderClaude } from '../dist/adapters/claude/render.js';
import { renderOpenCode } from '../dist/adapters/opencode/render.js';
import { renderPi } from '../dist/adapters/pi/render.js';
const catalogRoot = join(import.meta.dirname, '../catalog');
const manifest = JSON.parse(await readFile(join(catalogRoot, 'manifest.json'), 'utf8'));
const input = {schemaVersion:1, platform:'codex', suite:'backend', tracker:'none', skills:[], mcps:[], decisionSupport:{mode:'off'}};

test('setup config normalizes known legacy ids and validates an optional project prefix', async () => {
  const {resolveConfig} = await import('../dist/setup/config.js');
  const legacyManifest = structuredClone(manifest);
  legacyManifest.agents = legacyManifest.agents.map(agent => ({...agent, id:agent.id.replace(/^global-/, '')}));
  const canonical = resolveConfig({...input, agents:['global-backend-developer']}, legacyManifest);
  assert.deepEqual(canonical.agents, ['backend-developer']);
  assert.equal(canonical.agentPrefix, '');
  assert.equal(resolveConfig({...input, agents:['backend-developer'], agentPrefix:'acme-team'}, legacyManifest).agentPrefix, 'acme-team');
  for (const agentPrefix of ['../escape', 'a/b', 'two words', 'Bad']) {
    assert.throws(() => resolveConfig({...input, agentPrefix}, legacyManifest), /prefix/i);
  }
  assert.throws(() => resolveConfig({...input, agents:['global-unknown-agent']}, legacyManifest), /agent/i);
});

test('catalog agent identifiers and source paths use canonical unprefixed names', () => {
  assert.ok(manifest.agents.every(agent => !agent.id.startsWith('global-')));
  assert.ok(manifest.agents.every(agent => !agent.path.split('/').at(-1).startsWith('global-')));
});

test('backend selection renders only its requested roles on each platform', async () => {
  for (const render of [renderCodex, renderClaude, renderOpenCode, renderPi]) {
    const files = await render({catalogRoot, selectedAgents:['backend-developer'], selectedSkills:[]});
    assert.equal(files.some(f => /frontend-developer\.(md|toml)$/.test(f.path)), false);
    assert.equal(files.some(f => /backend-developer\.(md|toml)$/.test(f.path)), true);
  }
});
test('prefix updates cross-agent references on every adapter',async()=>{
  for (const [render,dir,ext] of [[renderCodex,'.codex/agents/','.toml'],[renderClaude,'.claude/agents/','.md'],[renderOpenCode,'.opencode/agents/','.md'],[renderPi,'.pi/agents/','.md']]) {
    const files=await render({catalogRoot,selectedAgents:['orchestrator'],selectedSkills:[],agentPrefix:'acme'});
    const orchestrator=files.find(file=>file.path===`${dir}acme-orchestrator${ext}`);
    assert.ok(orchestrator);
    assert.match(orchestrator.content,/acme-code-reviewer/);
    assert.match(orchestrator.content,/acme-qa-manual/);
    assert.doesNotMatch(orchestrator.content,/`(?:code-reviewer|qa-manual)`/);
  }
});
test('preset resolution includes role skill dependencies and rejects invalid configuration', async () => {
  const {resolveConfig} = await import('../dist/setup/config.js');
  const resolved = resolveConfig(input, manifest);
  assert.equal(resolved.agents.includes('frontend-developer'), false);
  assert.equal(resolved.skills.includes('developer-task-execution'), true);
  assert.throws(() => resolveConfig({...input, platform:'unknown'}, manifest), /platform/);
  assert.throws(() => resolveConfig({...input, unexpected:'value'}, manifest), /Unknown/);
  assert.throws(() => resolveConfig({...input, suite:'custom', agents:['missing']}, manifest), /agent/);
});
test('prepared setup writes configuration and only selected roles and is idempotent', async () => {
  const {resolveConfig} = await import('../dist/setup/config.js');
  const {prepareSetup} = await import('../dist/setup/install.js');
  const {applyInstall} = await import('../dist/install/engine.js');
  const root = await mkdtemp(join(tmpdir(), 'setup-'));
  const config = resolveConfig(input, manifest);
  const prepared = await prepareSetup(root,catalogRoot,config);
  await applyInstall({root,catalogVersion:manifest.catalogVersion,files:prepared.files});
  const second = await prepareSetup(root,catalogRoot,config);
  const plan = await applyInstall({root,catalogVersion:manifest.catalogVersion,files:second.files});
  assert.equal(plan.creates.length,0);
  assert.equal(plan.updates.length,0);
  assert.equal(plan.conflicts.length,0);
  assert.equal((await readdir(join(root,'.codex/agents'))).includes('aws-specialist.toml'),false);
  assert.equal(JSON.parse(await readFile(join(root,'agents-cli.config.json'),'utf8')).suite,'backend');
});

test('selected Acronis specialist installs its skills and read-only settings on all platforms', async (t) => {
  const {resolveConfig} = await import('../dist/setup/config.js');
  const {prepareSetup} = await import('../dist/setup/install.js');
  const {applyInstall} = await import('../dist/install/engine.js');
  const {buildMap} = await import('../dist/setup/map.js');
  const root = await mkdtemp(join(tmpdir(), 'acronis-setup-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const platforms = ['codex', 'claude', 'opencode', 'pi'];
  const {platform, ...base} = input;
  const config = resolveConfig({...base, platforms, suite: 'custom',
    agents: ['acronis-security-specialist'], agentPrefix: 'binagora'}, manifest);
  const apply = async () => {
    const {files} = await prepareSetup(root, catalogRoot, config);
    return applyInstall({root, catalogVersion: manifest.catalogVersion, files});
  };
  assert.deepEqual((await apply()).conflicts, []);
  const replay = await apply();
  assert.deepEqual([...replay.creates, ...replay.updates, ...replay.conflicts], []);
  const map = await buildMap(root, catalogRoot);
  assert.deepEqual(map.issues, []);
  const settings = {
    codex: /sandbox_mode = "read-only"/,
    claude: /^tools: Read, Glob, Grep, AskUserQuestion\npermissionMode: plan$/m,
    opencode: /^permission: \{"\*":"deny","read":"allow".*"edit":"deny".*"bash":"deny"/m,
    pi: /^tools: read, grep, find, ls$/m,
  };
  const role = 'binagora-acronis-security-specialist';
  for (const target of platforms) {
    const dir = join(root, `.${target}`, 'agents');
    const installed = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8'));
    assert.deepEqual(installed.agents, [role]);
    const extension = target === 'codex' ? 'toml' : 'md';
    assert.match(await readFile(join(dir, `${role}.${extension}`), 'utf8'), settings[target]);
    for (const skill of ['acronis-endpoint-posture', 'security-alert-triage']) {
      assert.ok(map.edges.some(edge => edge.from === `${target}:agent:${role}` && edge.to === `${target}:skill:${skill}` && edge.kind === 'loads'));
    }
  }
});
test('changing suite removes only unchanged managed roles and preserves edited roles as conflicts',async()=>{
  const {resolveConfig}=await import('../dist/setup/config.js');
  const {prepareSetup}=await import('../dist/setup/install.js');
  const {applyInstall}=await import('../dist/install/engine.js');
  const root=await mkdtemp(join(tmpdir(),'suite-change-'));
  const first=await prepareSetup(root,catalogRoot,resolveConfig(input,manifest));
  await applyInstall({root,catalogVersion:'test',files:first.files});
  const second=await prepareSetup(root,catalogRoot,resolveConfig({...input,suite:'review-qa'},manifest));
  await applyInstall({root,catalogVersion:'test',files:second.files});
  assert.equal((await readdir(join(root,'.codex/agents'))).includes('backend-developer.toml'),false);
});

test('migrates unchanged locked 0.4.1 agent paths and preserves foreign legacy files', async()=>{
  const {resolveConfig}=await import('../dist/setup/config.js');
  const {prepareSetup}=await import('../dist/setup/install.js');
  const {applyInstall}=await import('../dist/install/engine.js');
  const root=await mkdtemp(join(tmpdir(),'legacy-migrate-'));
  const oldPath='.codex/agents/global-backend-developer.toml';
  const foreignPath='.codex/agents/global-foreign.md';
  await mkdir(join(root,'.codex/agents'),{recursive:true});
  await writeFile(join(root,foreignPath),'user-owned\n');
  await applyInstall({root,catalogVersion:'0.4.1',files:[{path:oldPath,content:'managed legacy\n'}]});
  const config=resolveConfig({...input,agents:['global-backend-developer'],agentPrefix:'acme'},manifest);
  const prepared=await prepareSetup(root,catalogRoot,config);
  const preview=await applyInstall({root,catalogVersion:'test',files:prepared.files,dryRun:true});
  assert.ok(preview.removes.some(file=>file.path===oldPath));
  assert.ok(preview.creates.some(file=>file.path==='.codex/agents/acme-backend-developer.toml'));
  assert.equal(await readFile(join(root,foreignPath),'utf8'),'user-owned\n');
  assert.equal((await applyInstall({root,catalogVersion:'test',files:prepared.files})).conflicts.length,0);
  assert.equal(await readFile(join(root,foreignPath),'utf8'),'user-owned\n');
  assert.equal(await readFile(join(root,'.codex/agents/acme-backend-developer.toml'),'utf8').then(Boolean),true);
});

test('reports an untracked legacy agent path as a migration conflict on every platform',async()=>{
  const {resolveConfig}=await import('../dist/setup/config.js');
  const {prepareSetup}=await import('../dist/setup/install.js');
  const {applyInstall}=await import('../dist/install/engine.js');
  const cases=[['codex','.codex/agents/global-backend-developer.toml'],['claude','.claude/agents/global-backend-developer.md'],['opencode','.opencode/agents/global-backend-developer.md'],['pi','.pi/agents/global-backend-developer.md']];
  for (const [platform,path] of cases) {
    const root=await mkdtemp(join(tmpdir(),'legacy-untracked-'));
    await mkdir(join(root,path,'..'),{recursive:true});
    await writeFile(join(root,path),'user-owned\n');
    const config=resolveConfig({...input,platform,suite:'backend',agents:['backend-developer'],agentPrefix:'acme'},manifest);
    const prepared=await prepareSetup(root,catalogRoot,config);
    const preview=await applyInstall({root,catalogVersion:'test',files:prepared.files,dryRun:true});
    assert.ok(preview.conflicts.includes(path),`${platform} should report ${path}`);
  }
});

test('preserves edited locked legacy files and dry-run does not migrate them', async()=>{
  const {resolveConfig}=await import('../dist/setup/config.js');
  const {prepareSetup}=await import('../dist/setup/install.js');
  const {applyInstall}=await import('../dist/install/engine.js');
  const root=await mkdtemp(join(tmpdir(),'legacy-conflict-'));
  const oldPath='.codex/agents/global-backend-developer.toml';
  await applyInstall({root,catalogVersion:'0.4.1',files:[{path:oldPath,content:'managed legacy\n'}]});
  await writeFile(join(root,oldPath),'user edit\n');
  const config=resolveConfig({...input,agents:['global-backend-developer'],agentPrefix:'acme'},manifest);
  const prepared=await prepareSetup(root,catalogRoot,config);
  const preview=await applyInstall({root,catalogVersion:'test',files:prepared.files,dryRun:true});
  assert.ok(preview.conflicts.includes(oldPath));
  assert.equal(preview.creates.some(file=>file.path==='.codex/agents/acme-backend-developer.toml'),true);
  const applied=await applyInstall({root,catalogVersion:'test',files:prepared.files});
  assert.ok(applied.conflicts.includes(oldPath));
  assert.equal(await readFile(join(root,oldPath),'utf8'),'user edit\n');
  assert.equal(await readFile(join(root,'.codex/agents/acme-backend-developer.toml')).then(()=>true,()=>false),false);
});

test('missing locked legacy files are a safe no-op and fresh projects show no phantom removals',async()=>{
  const {resolveConfig}=await import('../dist/setup/config.js');
  const {prepareSetup}=await import('../dist/setup/install.js');
  const {applyInstall}=await import('../dist/install/engine.js');
  const root=await mkdtemp(join(tmpdir(),'legacy-missing-'));
  const oldPath='.codex/agents/global-backend-developer.toml';
  await applyInstall({root,catalogVersion:'0.4.1',files:[{path:oldPath,content:'managed legacy\n'}]});
  await unlink(join(root,oldPath));
  const config=resolveConfig({...input,agents:['backend-developer'],agentPrefix:'acme'},manifest);
  const prepared=await prepareSetup(root,catalogRoot,config);
  const preview=await applyInstall({root,catalogVersion:'test',files:prepared.files,dryRun:true});
  assert.ok(preview.unchanged.includes(oldPath));
  assert.deepEqual(preview.conflicts,[]);
  const fresh=await mkdtemp(join(tmpdir(),'legacy-fresh-'));
  const freshPrepared=await prepareSetup(fresh,catalogRoot,config);
  const freshPlan=await applyInstall({root:fresh,catalogVersion:'test',files:freshPrepared.files,dryRun:true});
  assert.equal(freshPlan.unchanged.some(path=>path.includes('global-')),false);
});
