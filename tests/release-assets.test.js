import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");

test("installer resolves releases through the GitHub API and verifies checksums", async () => {
  const installer = await readFile(join(root, "install.sh"), "utf8");
  assert.match(installer, /releases\/latest/);
  assert.match(installer, /AGENTS_CLI_VERSION/);
  assert.match(installer, /SHA256SUMS/);
  assert.match(installer, /sha256sum|shasum/);
  assert.match(installer, /npm install --global/);
  assert.doesNotMatch(installer, /github\.com\/.*\.html/);
});

test("npm package uses the scoped identity and preserves the CLI executable", async () => {
  const manifest = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
  assert.equal(manifest.name, "@matiasnjacob/agents-cli");
  assert.equal(manifest.version, "0.10.0");
  const lock = JSON.parse(await readFile(join(root, "package-lock.json"), "utf8"));
  assert.equal(lock.version, manifest.version);
  assert.equal(lock.packages[""].version, manifest.version);
  const changelog = await readFile(join(root, "CHANGELOG.md"), "utf8");
  assert.match(changelog, /^## 0\.10\.0/m);
  assert.equal(manifest.bin["agents-cli"], "dist/cli/index.js");
  assert.equal(manifest.publishConfig.access, "public");
  assert.equal(manifest.repository.url, "git+https://github.com/matiasnjacob/agents-cli.git");
});

test("release workflow requests provenance permissions and attests the tarball", async () => {
  const workflow = await readFile(join(root, ".github/workflows/release.yml"), "utf8");
  assert.match(workflow, /id-token:\s*write/);
  assert.match(workflow, /attestations:\s*write/);
  assert.match(workflow, /actions\/attest-build-provenance@v2/);
  assert.match(workflow, /subject-path: release\/\*\.tgz/);
  assert.match(workflow, /cd release && sha256sum [^\n]+ > SHA256SUMS/);
  assert.doesNotMatch(workflow, /sha256sum ["']?release\//);
});

test("release publishes the scoped package through OIDC after tests and before GitHub assets", async () => {
  const workflow = await readFile(join(root, ".github/workflows/release.yml"), "utf8");
  assert.match(workflow, /node-version:\s*24/);
  assert.match(workflow, /registry-url:\s*https:\/\/registry\.npmjs\.org/);
  assert.match(workflow, /TAG_VERSION="\$\{RELEASE_TAG#v\}"/);
  assert.match(workflow, /npm publish ["']?\.\/release\/.*outputs\.package.*--access public/);
  assert.match(workflow, /below required 11\.5\.1/);
  assert.match(workflow, /id:\s*package_release_asset/);
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /release_tag:/);
  assert.match(workflow, /canonical v<semver> tag/);
  assert.match(workflow, /format\('refs\/tags\/\{0\}', inputs\.release_tag\)/);
  assert.match(workflow, /\^v\(0\|\[1-9\]\[0-9\]\*\)/);
  assert.match(workflow, /0\|\[1-9\]\[0-9\]\*\|\[0-9\]\*\[A-Za-z-\]/);
  assert.doesNotMatch(workflow, /NODE_AUTH_TOKEN|NPM_TOKEN/);
  assert.ok(workflow.indexOf("TAG_VERSION=") < workflow.indexOf("run: npm publish"));
  assert.ok(workflow.indexOf("run: npm test") < workflow.indexOf("run: npm publish"));
  assert.ok(workflow.indexOf("run: npm publish") < workflow.indexOf("gh release create"));
  assert.match(workflow, /gh release create "\$RELEASE_TAG"/);
});

test("release smoke-tests the packed CLI before publishing", async () => {
  const workflow = await readFile(join(root, ".github/workflows/release.yml"), "utf8");
  const smoke = await readFile(join(root, "scripts/smoke-package.mjs"), "utf8");
  assert.match(workflow, /name: Smoke test packaged CLI/);
  assert.match(workflow, /node scripts\/smoke-package\.mjs "\.\/release\/\$\{\{ steps\.package_release_asset\.outputs\.package \}\}"/);
  assert.ok(workflow.indexOf("name: Smoke test packaged CLI") < workflow.indexOf("name: Attest release tarball"));
  assert.match(smoke, /node_modules["'],\s*["']\.bin["'],\s*["']agents-cli/);
  assert.match(smoke, /--version/);
  assert.match(smoke, /--dry-run/);
  assert.match(smoke, /doctor/);
  assert.match(smoke, /doctor\.ok/);
  assert.match(smoke, /npm",\s*\["install"/);
});

test("README leads with scoped npm installation and documents the registry bootstrap", async () => {
  const readme = await readFile(join(root, "README.md"), "utf8");
  assert.match(readme, /npm install --global @matiasnjacob\/agents-cli/);
  assert.match(readme, /agents-cli setup/);
  assert.match(readme, /SHA256SUMS/);
  assert.match(readme, /install\.sh/);
  assert.doesNotMatch(readme, /The project does not publish to npm at this time/);

  const publishing = await readFile(join(root, "docs/npm-publishing.md"), "utf8");
  assert.match(publishing, /npm stage publish/);
  assert.match(publishing, /npm stage reject/);
  assert.match(publishing, /0\.0\.0-stage/);
  assert.match(publishing, /first successful publish within 2 days/);
});
