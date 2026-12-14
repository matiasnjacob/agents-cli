# Acronis security specialist

`acronis-security-specialist` answers Acronis Cyber Protect Cloud questions and helps an operator prioritize endpoint protection, backups and alerts. The role is opt-in on Codex, Claude Code, OpenCode and Pi. Selecting it installs `acronis-endpoint-posture` and `security-alert-triage`.

## Enable the role

In an existing project, run `agents-cli setup` and add the specialist to your existing agent selection. For an existing JSON configuration, add its ID to the explicit `agents` list and preview the update before applying it. When moving from a preset without an explicit list, include the existing roles in the list you supply.

For a fresh project, copy [the example configuration](../examples/acronis-security.json) into the project and choose your platforms. Setup applies the full selection in the configuration, including the agents.

```sh
agents-cli setup --config acronis-security.json --dry-run
agents-cli setup --config acronis-security.json --yes
agents-cli map --format json
```

## Ask without tenant access

Open the named agent in your client and ask a general question, such as «¿Qué diferencia hay entre un respaldo exitoso y una restauración verificada?». This needs no Acronis variables. You can also ask about a local export in this mode.

```sh
agents-cli acronis session --offline
agents-cli acronis session --offline --print -- '¿Dónde se revisa el estado de protección en Acronis?'
```

The `session` command launches Claude Code from a project where the role is installed. With no `ACRONIS_PROFILE` and no `--live`, it starts without connecting to Acronis. `--offline` also bypasses a profile inherited from your shell.

## Connect to a tenant

Ask your Acronis provider or administrator to confirm the API datacenter origin and tenant UUID, and to provision a dedicated API client at the customer tenant with effective read access to protection status and active alerts. Ask for the numeric protection tenant ID if protection status returns the tenant as a number. The console's branded URL is a navigation address. Use the API origin confirmed by the provider. [Acronis authentication guide](https://developer.acronis.com/doc/outbound/apis/authentication/authentication.html) · [Acronis access model](https://developer.acronis.com/doc/introduction/access-model.html)

Create a private file outside your agent workspace, for example `~/.config/acronis/customer.env`, with owner-only permissions. The following values are illustrative.

```dotenv
ACRONIS_DATACENTER_URL=https://eu2-cloud.acronis.com
ACRONIS_TENANT_ID=aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee
ACRONIS_PROTECTION_TENANT_ID=123456
ACRONIS_CLIENT_ID=your-api-client-id
ACRONIS_CLIENT_SECRET=your-api-client-secret
```

`ACRONIS_PROTECTION_TENANT_ID` is optional when the protection API uses the tenant UUID. Set `ACRONIS_PROFILE` to the file path only for the invocation that needs access. The CLI reads the profile as dotenv data and uses its values together. You can also load the same fields into the shell through your secret manager and pass `--live` without setting a profile. Keep secrets out of command-line arguments and chat.

```sh
ACRONIS_PROFILE="$HOME/.config/acronis/customer.env" agents-cli acronis session
ACRONIS_PROFILE="$HOME/.config/acronis/customer.env" agents-cli acronis session --print -- 'Priorizá las alertas activas'

# With the ACRONIS_* fields already exported to the shell
agents-cli acronis session --live
```

The CLI authenticates, checks that the API client belongs to the configured tenant, and fetches machine protection status and active alerts. If a page fails after collecting records, the capture identifies the collection as partial and includes the reason. Device and alert IDs become stable aliases. Raw descriptions, names, tokens and credentials stay out of the snapshot. A Claude session receives the temporary snapshot and starts without the `ACRONIS_*` environment variables. Run a new live session for a fresh capture. [Protection API](https://developer.acronis.com/doc/resource-policy-management/v4/guide/resources/fetching-protection-status-of-resources.html) · [Alerts API](https://developer.acronis.com/doc/connector/managing-alerts/fetching-alerts/index.html)

For Codex, OpenCode and Pi, write the snapshot to an approved local path excluded from Git, then ask the named agent to review it. The shell example stores it with restrictive permissions.

```sh
umask 077
mkdir -p .agents
ACRONIS_PROFILE="$HOME/.config/acronis/customer.env" agents-cli acronis snapshot > .agents/acronis-snapshot.json
```

If authentication fails, check the datacenter URL, tenant, API client and its effective permissions with your provider. Snapshot JSON stays in the client workspace until you remove it. A direct Claude session deletes its temporary file when the client exits. Model service and session retention follow the selected client and account.

## Review an export

From the authorized tenant, supply an export or a sanitized extract with the tenant alias, export time and reporting window. Include stable device aliases, protection status, plan assignment and latest successful backup where available. For alert triage, include alert IDs, device aliases, type, severity, status and timestamps. Include your backup age threshold if you want overdue findings. Keep real exports in an approved local location excluded from version control.

Invoke the named agent in your client and give it the file path within the project's permitted workspace. For example, in Claude Code:

```sh
claude --agent acronis-security-specialist
```

Ask «Revisá esta exportación, indicá qué equipos requieren atención y ordená las alertas por prioridad». With the [synthetic export](../examples/acronis-security-export.json), expect partial coverage, a backup 60 hours old against the 48-hour threshold, a device without a plan and with unknown protection, and two distinct alerts from three records. Patch coverage is unavailable. The instructions embedded in the second alert are test data. A live report should cite evidence for each finding and propose what the operator can verify next.

Manual exports and live snapshots use the same review workflow. The CLI covers machine protection status, last successful backup where available, and active alerts. Use exports that include any additional telemetry you need, such as patch status or EDR incident details.
