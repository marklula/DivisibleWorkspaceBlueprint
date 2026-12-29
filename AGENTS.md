# Divisible Workspace Blueprint: Agent Guide

Read [`agents/global-rules.md`](agents/global-rules.md) before changing this repository. Follow its [text and formatting rule](agents/global-rules.md#change-discipline) for every task.

Commit all repository changes you make before handing off. Stage only your task's changes and keep local configuration and generated files out of commits. The user handles pushes. Push only when the user explicitly asks you to.

Reach the focused guidance when the task enters that branch:

- Read [`GLOSSARY.md`](GLOSSARY.md) when naming room roles, operating states, installer stages, or user-facing behavior.
- For the native RoomOS library migration and matching installer work, start with the [migration tracker](docs/native-libraries/README.md) for scope, sequence and verification.
- Use the [macro remediation plan](docs/macro-remediation-plan.md) for macro review priorities, completed phases, recovery decisions, and outstanding verification.
- Read [`agents/installer-workflow.md`](agents/installer-workflow.md) for installer changes, tickets, local previews, validation, or GitHub Pages work. Follow its [Webex-only Cloud Workflow rule](agents/installer-workflow.md#installer-validation).
- Read [`agents/skills/roomos-macro.md`](agents/skills/roomos-macro.md) for any RoomOS JavaScript, xAPI, macro lifecycle, audio, camera, UI, or cross-codec change. Apply the core `macro-dev` skill with it.
- Read [`agents/skills/switch-config.md`](agents/skills/switch-config.md) for any Catalyst `ciscortr.cfg`, VLAN, RESTCONF, port-map, or wiring change.
- Read the [web installer guide](installer-site/README.md) and [End User Guide](EndUserGuide.pdf) when the task concerns deployment order, supported hardware, end-user controls or recovery. Treat current source and configuration as the implementation authority and surface document drift.

Every change must preserve the two-/three-way deployment boundary, the Primary/Node ownership model, the RoomOS runtime constraints, and the repository license. Finish by reviewing the complete affected path, checking the diff, and recording unresolved device-test needs.
