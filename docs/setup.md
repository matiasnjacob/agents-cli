# Interactive setup

Install agents-cli from npm, verify the installed version, then run
`agents-cli setup` in the repository to configure it:

```sh
npm install --global @matiasnjacob/agents-cli
agents-cli --version
agents-cli setup
```

Node.js >=20 is required. Install your AI runtime separately. Setup installs the selected agents, skills and MCP configuration into the project. If the CLI reports `setup` or
`--version` as unknown, run `command -v agents-cli` and
`npm list --global @matiasnjacob/agents-cli` to check which executable is active.

The wizard selects platform, suite, agents, tracker, MCPs, skills and optional JEV.
Use the arrow keys and Enter for single choices; use the arrow keys, Space to
toggle, and Enter to finish each multi-select. The preset and any previous
configuration are preselected. The banner identifies Agents-Cli by Matias Jacob.
An optional lowercase kebab-case project prefix (for example `acme`) is applied
to visible agent names, runtime IDs and generated filenames. Leave it blank to
keep the canonical names. Ctrl-C cancels before application. The final summary
lists every planned create, update, removal and conflict before confirmation.

Suites are `complete`, `backend`, `frontend`, `review-qa` and `custom`. Roles can be
adjusted independently. Required skills are included automatically. Existing setup
choices are offered as defaults. A platform selection is explicit; multiple legacy
installations are never silently resolved by `update`.

## Replay and previews

```sh
agents-cli suites list
agents-cli mcp list --platform claude
agents-cli setup --config examples/backend-claude.json --dry-run
agents-cli setup --config examples/backend-claude.json --yes
agents-cli update --dry-run
```

Paths are relative to the current repository or absolute. Setup writes the resolved
`agents-cli.config.json` so another person can reproduce selections. No terminal is
required with `--config --yes` or `--config --dry-run`. `--yes` without a config is
rejected. New commands reject unknown, repeated or missing-value flags.

The engine detects local edits using `.agents-cli.lock.json`. When reading a
0.4.1 configuration, known `global-*` agent IDs are normalized automatically.
Applying setup removes only unchanged legacy files recorded in the lock and
replaces them with canonical or prefixed filenames. Edited and untracked legacy
files are preserved; edited locked files are reported as conflicts. Conflicts prevent all
installation writes. Unchanged managed roles and skills no longer selected are
removed with backups; edited ones remain conflicts. Changing platforms preserves
other platforms' files. `skills add` preserves the setup selection and subsequent
update preview sees the new skill.

Preview lists creates, updates, removals, unchanged files, conflicts and pending
steps. A dry-run can resolve external sources in temporary staging, without writing
into the project or installing packages. Legacy `init` retains its explicit-flag
contract and installs all seven roles.

## MCP support

| Integration | Codex | Claude | OpenCode | Pi |
| --- | --- | --- | --- | --- |
| GitHub | HTTP, GITHUB_TOKEN | HTTP, GITHUB_TOKEN | Remote, GITHUB_TOKEN | Manual/pending |
| Linear | HTTP, OAuth | HTTP, OAuth | Remote, OAuth | Manual/pending |
| Trello | Manual/pending | Manual/pending | Manual/pending | Manual/pending |
| JEV | stdio | stdio | Local | CLI through bash |

GitHub uses its official remote endpoint; Linear uses `https://mcp.linear.app/mcp`.
Trello does not have a verified portable provider bundled in this release. Selecting
a tracker installs the matching workflow and proposes its MCP; an unselected or
unsupported connection is explicitly pending.

MCPs use names prefixed with `agents-cli-` in `.codex/config.toml`, `.mcp.json` or
`opencode.json`/`opencode.jsonc`. TOML comments and sections outside the managed block
are retained. JSONC edits retain comments and unrelated values. Existing managed
entries must still match ownership metadata under `.agents/mcp-state-*.json`;
unmanaged name collisions are conflicts. Ambiguous OpenCode JSON/JSONC files are
rejected. Configuring JEV stdio requires `agents-cli` on the runtime PATH.

Tokens are environment references, never expanded while generating files. Set
`GITHUB_TOKEN` in the runtime environment, or complete Linear OAuth in the runtime.
Authentication and actual tool calls are separate from writing configuration.
`doctor` reports local configuration and credential-variable presence; it does not
claim OAuth or remote tools have been tested.

## External skills

Use skills.sh to identify a skill's source. In the wizard, paste a JSON array with
the GitHub repository, full 40-character commit SHA and skill directory, or use the
same object in the configuration's `skills` array:

```json
{
  "id": "my-skill",
  "repository": "owner/repository",
  "revision": "0123456789abcdef0123456789abcdef01234567",
  "path": "skills/my-skill"
}
```

The example SHA illustrates the format; supply an existing source commit. Git is
required to download external skills. The installer copies text resources without
executing their scripts, requires a nonempty license file, rejects symlinks and
binary resources, and limits the directory to 500 files and 2 MB. A license file is
recorded for review; its presence is not a legal assessment of permitted use.
Source revision, license and resource hashes are recorded in
`.agents/external-skills.json`, itself tracked by the installation lockfile.

## Recovery

Updates/removals are backed up under `.agents-cli-backups/<timestamp>`. A failed
apply restores files already changed and removes only new files it created. Empty
directories may remain. Recovery failures identify paths requiring manual attention;
inspect backups before retrying. Abrupt termination is not a transactional filesystem
guarantee. A preexisting `*.agents-cli-tmp` file is preserved and blocks the write.

References: [Claude project MCP](https://code.claude.com/docs/en/mcp),
[OpenCode MCP](https://opencode.ai/docs/mcp-servers/),
[Codex MCP](https://developers.openai.com/codex/mcp),
[GitHub MCP](https://github.com/github/github-mcp-server),
[Linear MCP](https://linear.app/docs/mcp).

## Guided sign-in and final checks

After you apply the interactive plan, setup checks only the selected integrations. If Homebrew is available it asks before installing missing tools with `brew install gh`, `brew install awscli` or `brew install direnv`. Without Homebrew, install missing tools yourself and rerun setup. Existing valid sessions skip sign-in.

| Selection | What setup does | Remaining action |
| --- | --- | --- |
| GitHub MCP | Checks the active github.com account and offers [GitHub CLI browser login](https://cli.github.com/manual/gh_auth_login) | Supply `GITHUB_TOKEN` separately for the remote MCP on supported clients. Setup never copies the CLI token. |
| `aws-specialist` | Checks `aws sts get-caller-identity`, offers [AWS SSO configuration and login](https://docs.aws.amazon.com/cli/latest/userguide/cli-configure-sso.html) and checks again | Choose a profile before setup with `AWS_PROFILE=my-profile agents-cli setup` or use the active/default profile. Use the same profile for doctor and the runtime. SSO configuration can update `~/.aws/config`. |
| Linear MCP | Configures OAuth on supported platforms | Complete sign-in in your AI client. No Linear API key is needed. |
| JEV | Prepares the configured key in `.env` | Fill in `TYPESAFE_API_KEY` or your configured variable. |

The final checklist marks supplied variables with `[x]` and missing ones with `[ ]`. Edit the indicated entries privately and run `agents-cli doctor`. It checks variable presence and runs the selected GitHub CLI and AWS session checks, which may contact those services. It cannot validate MCP permissions, Linear OAuth or TypeSafe key validity. A warning leaves the project installed. Rerun setup to retry a skipped login.

Automation with `--yes`, previews, updates and skill edits never launch installers or sign-in prompts.

## Environment file and direnv

When the selected integrations need credentials, setup prepares `.env` with empty placeholders and a `.gitignore` entry. Existing keys and values are preserved. Setup creates new `.env` files with mode `0600`, outside the managed-file lock and backups. Linear uses OAuth and Engram needs no variable.

- JEV reads its configured API key from the shell or from `.env` when its CLI or MCP server starts in the project.
- For GitHub MCP, start the agent runtime with `agents-cli env -- codex` (substitute your runtime) or export `GITHUB_TOKEN` yourself. The launcher loads the GitHub key for projects with GitHub selected and passes it only to the command it starts.
- Exported shell variables take precedence. Keep project options in `agents-cli.config.json` and credentials in your local secret store or `.env`.

Interactive setup offers direnv with Yes preselected. Confirm it only in a trusted project because the loader imports the entire `.env` into your shell. You can also request it explicitly with either command.

```sh
agents-cli setup --direnv
agents-cli setup --config agents-cli.config.json --yes --direnv
```

With direnv installed, setup creates the standard `.envrc` containing `dotenv_if_exists .env` when needed and runs `direnv allow .envrc`. It can also authorize the identical file generated by a previous setup. Review and authorize custom files yourself. `--dry-run` previews the action. With the [shell hook](https://direnv.net/docs/hook.html) enabled, direnv loads the environment when you return to the prompt.

`agents-cli doctor` reports credential availability without printing values. If credentials are empty, fill them in when you want to use the corresponding integration.

## Per-project permission overrides

Each catalog agent ships with default permissions (for example `bash: "ask"`). To change them for one project, add `permissions` to `agents-cli.config.json`, keyed by the canonical agent id (without any prefix):

```json
{
  "permissions": {
    "backend-developer": { "bash": "deny", "webfetch": "ask" },
    "qa-manual": { "edit": { "*": "deny", "evidence/**": "allow" } }
  }
}
```

Values are `allow`, `ask`, `deny`, or a pattern map of those (paths, commands). Overrides are applied before rendering, so every platform adapter sees them (Claude tool lists, OpenCode/Codex metadata, Pi tool allowlists); `setup`, `update` and `check` all honor them, and the setup plan lists them under "Permission overrides".

Narrowing is always allowed. An override that would let an agent do more than its catalog default for any pattern (for example `bash: "ask"` to `"allow"`) is rejected unless the config also sets `"allowPermissionWidening": true`, which makes the decision visible in the diff. Unknown permission names, unselected agents and invalid values are errors, so typos never silently do nothing.

## `init` is a non-interactive entry to the same engine

`agents-cli init --platform <p> --tracker <t> [--skills a,b] [--yes] [--dry-run]` runs the setup engine with the `complete` suite. It installs the required and external skills (including `brainstorming`), prepares `.env` when credentials are needed, and records `agents-cli.config.json` for `check`, `update` and `uninstall`.

If the project already has an `agents-cli.config.json`, `init` extends it instead of replacing it: the platform is added, the requested skills are merged, and the suite, agents, prefix and permission overrides are kept. A different `--tracker` than the configured one is an error. Use `setup` for the interactive wizard.
