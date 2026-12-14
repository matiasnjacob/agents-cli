import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

async function smokePackage(tarball) {
  const tempRoot = await mkdtemp(join(tmpdir(), "agents-cli-package-smoke-"));
  const prefix = join(tempRoot, "prefix");
  const project = join(tempRoot, "project");
  const cache = join(tempRoot, "npm-cache");

  try {
    await mkdir(project);
    execFileSync("npm", ["install", "--prefix", prefix, "--no-audit", "--no-fund", "--ignore-scripts", "--cache", cache, resolve(tarball)], { stdio: "inherit" });

    const packageRoot = join(prefix, "node_modules", "@matiasnjacob", "agents-cli");
    const manifest = JSON.parse(await readFile(join(packageRoot, "package.json"), "utf8"));
    const bin = join(prefix, "node_modules", ".bin", "agents-cli");
    const invoke = (args) => execFileSync(bin, args, { cwd: project, encoding: "utf8" });

    assert.equal(invoke(["--version"]).trim(), manifest.version, "--version must match the installed package metadata");
    assert.equal(invoke(["-v"]).trim(), manifest.version, "-v must match the installed package metadata");
    assert.match(invoke(["--help"]), /setup\s+Interactively configure the suite/);

    const config = join(packageRoot, "examples", "backend-claude.json");
    const setup = JSON.parse(invoke(["setup", "--config", config, "--dry-run"]));
    assert.equal(setup.dryRun, true);
    assert.deepEqual(await readdir(project), [], "setup --dry-run must not write project files");
    const applied = JSON.parse(invoke(["setup", "--config", config, "--yes"]));
    assert.equal(applied.dryRun, false);
    const doctor = JSON.parse(invoke(["doctor"]));
    assert.equal(doctor.ok, true, "doctor must pass after the packaged CLI applies its setup config");

    const securityProject = join(tempRoot, "acronis-security-project");
    await mkdir(securityProject);
    const invokeSecurity = (args) => JSON.parse(execFileSync(bin, args, { cwd: securityProject, encoding: "utf8" }));
    const securityConfig = join(packageRoot, "examples", "acronis-security.json");
    const setupArgs = ["setup", "--config", securityConfig];
    assert.equal(invokeSecurity([...setupArgs, "--dry-run"]).dryRun, true);
    assert.deepEqual(await readdir(securityProject), []);
    assert.deepEqual(invokeSecurity([...setupArgs, "--yes"]).conflicts, []);
    const repeated = invokeSecurity([...setupArgs, "--yes"]);
    assert.deepEqual([...repeated.creates, ...repeated.updates, ...repeated.conflicts], []);
    assert.equal(invokeSecurity(["check", "--json"]).upToDate, true);
    const map = invokeSecurity(["map", "--format", "json"]);
    assert.deepEqual(map.platforms, ["claude", "codex", "opencode", "pi"]);
    assert.deepEqual(map.issues, []);
    for (const platform of map.platforms) {
      const role = `${platform}:agent:acronis-security-specialist`;
      assert.ok(map.nodes.some(node => node.id === role));
      for (const skill of ["acronis-endpoint-posture", "security-alert-triage"]) {
        assert.ok(map.edges.some(edge => edge.from === role && edge.to === `${platform}:skill:${skill}` && edge.kind === "loads"));
      }
    }
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
}

const [tarball] = process.argv.slice(2);
if (!tarball) {
  console.error("Usage: node scripts/smoke-package.mjs <package-tarball>");
  process.exitCode = 2;
} else {
  try {
    await smokePackage(tarball);
    console.log("Packed CLI smoke test passed.");
  } catch (error) {
    console.error(`Packed CLI smoke test failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
