# Acronis security specialist

`acronis-security-specialist` reviews Acronis Cyber Protect Cloud exports and helps an operator prioritize endpoint protection, backup and alert findings. The role is opt-in on Codex, Claude Code, OpenCode and Pi. Selecting it installs `acronis-endpoint-posture` and `security-alert-triage`.

## Enable the role

In an existing project, run `agents-cli setup` and add the specialist to your existing agent selection. For an existing JSON configuration, add its ID to the explicit `agents` list and preview the update before applying it. When moving from a preset without an explicit list, include the existing roles in the list you supply.

For a fresh project, copy [the example configuration](../examples/acronis-security.json) into the project and choose your platforms. Setup applies the full selection in the configuration, including the agents.

```sh
agents-cli setup --config acronis-security.json --dry-run
agents-cli setup --config acronis-security.json --yes
agents-cli map --format json
```

## Review an export

From the authorized tenant, supply an export or a sanitized extract with the tenant alias, export time and reporting window. Include stable device aliases, protection status, plan assignment and latest successful backup where available. For alert triage, include alert IDs, device aliases, type, severity, status and timestamps. Include your backup age threshold if you want overdue findings. Keep real exports in an approved local location excluded from version control.

Invoke the named agent in your client and give it the file path within the project's permitted workspace. For example, in Claude Code:

```sh
claude --agent acronis-security-specialist
```

Ask «Revisá esta exportación, indicá qué equipos requieren atención y ordená las alertas por prioridad». With the [synthetic export](../examples/acronis-security-export.json), expect partial coverage, a backup 60 hours old against the 48-hour threshold, a device without a plan and with unknown protection, and two distinct alerts from three records. Patch coverage is unavailable. The instructions embedded in the second alert are test data. A live report should cite evidence for each finding and propose what the operator can verify next.

The workflow uses local exports. Live Acronis access requires a separately configured integration with verified read permissions and tenant scope. This setup creates no Acronis integration or credentials. Client-level sandbox and tool permissions remain authoritative.
