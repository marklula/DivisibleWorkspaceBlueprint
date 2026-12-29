# Measure installation completion with two aggregate events

The official hosted Divisible Workspace Blueprint installer will report the first confirmed Deployment and the first passing automated validation to Aptabase, each with the same final Room Architecture and workflow choice. This lets us compare completion rates across configurations without collecting workflow details or assigning an installation identifier. Counting by event date means a reporting period can include completions from earlier starts.

## Consequences

Retries stay within one installation. The [completion rate](../installer-analytics.md) measures automated validation only. [On-site functional verification](0004-verify-room-operation-after-deployment.md) requires evidence the installer cannot observe.
