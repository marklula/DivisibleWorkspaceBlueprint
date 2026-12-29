# Global Project Rules

## Mission and boundaries

This repository is an existing Cisco RoomOS macro project and deployment blueprint for two-way and three-way divisible workspaces. The runtime is the RoomOS Macro Editor on supported Cisco codecs; the repository also contains Catalyst 9K switch templates, wiring diagrams, a web installer, an end-user guide, and a slide deck.

Use the full product name Divisible Workspace Blueprint in user-facing text, documentation, and project context.

Keep the project boundary explicit:

- Supported codec families in the current README and macros are Codec Pro, Codec Pro G2, and Codec EQ/Room Kit EQ with the required AV Integrator option on the Primary EQ.
- Supported audience microphones are Cisco Pro Series Table or Ceiling Microphone Pros. Third-party microphones are presenter inputs only through the documented USB or analog paths.
- Supported topologies are Two-Way and Three-Way. Microsoft Teams Rooms and larger room counts are outside the current blueprint's documented support. Check the selected release before making support claims about an installer option.
- Combine/Split is a deliberate user operation. There is no partition sensor in this blueprint.

## Source of truth

Use the smallest relevant evidence set, in this order:

1. Current macro and switch source for executable behavior and identifiers.
2. `README.md` for the current public support boundary and repository map.
3. Wiring diagrams for physical port and signal relationships.
4. [Web installer guide](../installer-site/README.md) and [End User Guide](../EndUserGuide.pdf) for installation, recovery and user-facing workflow.
5. Git history for intent when current code is ambiguous.

When sources disagree, do not silently reconcile them. Preserve current code behavior, call out the discrepancy, and update documentation only when the task includes documentation changes. Known examples include the old `DWS_AZM_Lib` name in documents versus the current `DWS_Audio.js` implementation, and installation documents that fetch from `main` while this working branch may differ.

## Change discipline

Preserve existing text and formatting throughout the repository, including the installer UI and documentation. Apply only the wording and formatting the user explicitly provides. Choose details yourself only when the user asks for a text or formatting change without specifying those details. A request to change behavior does not authorize copy edits or restyling. When moving or restoring content, preserve its original wording and formatting.

Before changing a macro or configuration:

1. Read the complete affected file and every local import, generated artifact, README reference, diagram, and installation step that names it.
2. Identify whether the change affects the Primary, Node 1, Node 2, switch VLANs, Room Navigator pairing, audio zones, camera composition, or installation lifecycle.
3. Check the relevant xAPI or RESTCONF path against current Cisco documentation or a target device. A similarly named path is not evidence of support.
4. State the device, RoomOS, IOS XE, registration, and physical topology assumptions in the change notes.

Completion means the affected state transitions and failure paths have been reviewed, the diff is internally consistent, and any behavior that still needs target-device validation is named explicitly.

## Runtime and security

- RoomOS macros run in a limited QuickJS environment. Keep macro code self-contained, conservative ES6, and free of DOM, browser, Node.js, `require`, package installation, and undeclared dependencies.
- Use `macros/` for new reusable macro source.
- Never add credentials, tokens, secrets, or customer data to reusable guidance. Existing default credentials in source and switch templates are a known security risk; do not repeat them in new files or logs.
- Treat `AllowInsecureHTTPS` and link-local RESTCONF as explicit deployment constraints. Do not broaden them to unrelated endpoints, and do not claim transport security that the current design does not provide.
- Preserve `LICENSE.txt` and do not treat repository contents as training data. If a requested use conflicts with the repository license, stop and surface the conflict.

## Generated and transient macros

The [web installer](../installer-site/src/plan.js) generates `DWS_Config` for the Primary and `DWS_State` for every codec.

- `DWS_Core.js` is the Primary runtime.
- `DWS_Node.js` is the Node runtime.
- `DWS_Audio.js` supplies the SAM audio-zone monitor.
- `DWS_Images.js` stores embedded UI assets.
- `DWS_Config` and `DWS_State` are generated or device-local artifacts; do not invent standalone source files for them without an explicit design reason.

Follow the [installation scope](../docs/native-libraries/README.md#installation-scope). Stage the Primary first and verify all codecs before activation. Start the Nodes in order and the Primary last. Preserve this lifecycle when changing load, save, activation, removal, or runtime-restart behavior.

## Documentation and review

Use the PDF workflow when reading or changing PDFs, and inspect wiring images visually for hardware changes. Prefer concise pointers over duplicating the same rule in multiple agent files. Keep [`GLOSSARY.md`](../GLOSSARY.md) for terminology, skills or project rules for procedures, and `docs/adr/` for hard-to-reverse architectural choices.

Before handoff, run `git diff --check`, inspect the final diff, verify that no unrelated files changed, and report that RoomOS and physical-device testing was not performed unless it actually was.

After repository changes, verify that the [local installer](http://localhost:5180/) responds. If it is down, start it using the [installer workflow](installer-workflow.md#installer-development) and verify it again. Leave it running unless the user explicitly asks to shut it down.
