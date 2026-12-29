# Post Deployment implementation specification

**Divisible Workspace Blueprint · Approved design · Implementation and hardware qualification pending**

A technician can deploy a new Two-Way or Three-Way workspace, demonstrate the room functions, recover from interruptions, and hand over a report. Deployment verifies installation and startup. The installer reports **Installation Verified** only after the applicable checks pass and every workspace is independently operational in Split.

| To find | Use |
| --- | --- |
| Technician sequence, interfaces, configuration and report contents | [Functional specification](../post-deployment-validation.md) |
| Evidence and completion rules for each check | [Validation matrix](validation-matrix.md) |
| Primary and Node changes | [Runtime changes](runtime.md) |
| Ten phases, dependencies and decision coverage | [Delivery plan](delivery.md) |
| Failure scenarios and release qualification | [Test plan](test-plan.md) |
| Terminology and ownership | [Glossary](../../GLOSSARY.md) and [decisions](../adr/0001-primary-owned-coordination.md) |

## Start with compatibility

1. Identify the matched release and the capabilities available for each role. The first engineering work is PD-01 in the [delivery plan](delivery.md). Record the actual API paths, command schemas, permissions, payload shape, failure signals, and physical results before calling a capability supported.
2. At Begin Deployment, use [macro-source.js](../../installer-site/src/macro-source.js) to load the required [manifest and sources](../native-libraries/contracts.md#package-contract) from one revision. Reject an unresolved revision, a partial or empty download, or mixed sources. Use these exact files in compatibility checks, capacity checks, staging and readback. Record their revision in the report. Preserve that identity on same-run retries. Do not fetch a newer revision on validation resume.
3. Extend [plan.js](../../installer-site/src/plan.js) and [deploy.js](../../installer-site/src/deploy.js) to check the selected topology, Codec family, experience, screen encoding, switch model and required runtime behaviors against the qualified revision. Verify hardware qualification separately from the capabilities declared in the manifest.
4. During Deployment preflight, before writing Codec settings or macros, check each known prerequisite for mandatory reads on every selected device. Show the affected role and unsupported command, missing permission, or temporary outage. Offer reauthentication or recheck for recoverable errors. A known missing mandatory capability blocks Deployment. Defer evidence that only exists after activation, such as the new state and panels, until the corresponding stage. A missing optional signal follows the [matrix](validation-matrix.md).
5. Preserve [Primary staging](../primary-codec-deployment.md) and [Node activation order](../node-codec-deployment.md). Stage the Primary first, then all required Nodes. Start and verify Node 1, then Node 2 if present, then the Primary. Only fresh ordered startup logs for that run satisfy startup verification. A failed deployment follows the existing same-session full retry. After success, Post Deployment has no path to that retry.

## Shared engine and workflow boundaries

Implement the [shared validation decision](../adr/0007-share-validation-rules-across-workflows.md) under [installer-site/src](../../installer-site/src). Keep the existing navigation, language and pre-Deployment Installation Summary. The following module boundaries are implementation guidance. Existing filenames identify integration points.

| Component | Responsibility |
| --- | --- |
| [workflow.js](../../installer-site/src/workflow.js) and [main.js](../../installer-site/src/main.js) | Retain a sanitized snapshot at Deployment success, enter guided steps on Continue, render section progress, enable rechecks and expose Home resume. Replace the two fixed checkboxes and the handoff that currently discards all evidence. |
| Validation engine | Expand checks from the reviewed design, track prerequisites and current scenario, compare observations, schedule bounded reads, invalidate affected evidence and derive outcomes. Keep transport calls and UI state outside the rules. |
| [deployment-evidence.js](../../installer-site/src/deployment-evidence.js) | Reuse room scenarios and saved state parsing. Require the correct number and order of identities. Compare live evidence when present, including a live Split reading that contradicts saved Combined. Distinguish unavailable readings from contradictions. |
| Cloud adapter | Use [Webex APIs](../../installer-site/src/webex/api.js) and [Webex Codec operations](../../installer-site/src/webex/codec.js) for every installer device action. Keep the [localhost relay](../../installer-site/server/webex-local.mjs) aligned with approved reads. No browser connections to Codec addresses, local credentials, or alternate transport for Cloud validation. |
| Local adapter | Use [direct sessions](../../installer-site/src/device.js) to the reviewed addresses. Reopen scoped connections after Deployment closes its sockets. Match actual serials before accepting any result. Keep local credentials in memory only. |
| Recovery store | Save only the installation context and current evidence described below. Reopen through the same workflow and a fresh identity check. |
| Summary and report | Render the same current results in both destinations. Reuse [PDF layout utilities](../../installer-site/src/installation-summary-pdf.js) with a new report data projection. The existing pre-Deployment rows can contain usernames and pending results. |

Preserve Cloud account verification via Webex, including authenticated serial-matched reads for Use Existing Account. Keep earlier Switch Validation and the existing localhost versus Pages save behavior. Post Deployment has no Catalyst sign-in, VLAN check or switch write. Primary runtime operations on the room network remain under Primary control. In-service upgrades, sensor-driven transitions and additional room counts remain outside scope.

## Evidence sources

Prefer native status and configuration reads, then existing runtime evidence. If neither supplies a required observation, qualify a narrowly scoped read-only runtime diagnostic before using it. Any such diagnostic must work through Webex for Cloud, expose only named values and freshness, and leave macro activation and device settings unchanged. Never use raw DWS_Config, macro bodies, logs or arbitrary command execution as report or recovery data.

| Observation | Current source or gap | Engineering requirement |
| --- | --- | --- |
| Identity, experience, platform, active calls | [Shared operations](../../installer-site/src/device.js) and [Webex status list](../../installer-site/src/webex/codec.js) | Normalize and compare serials by role. Validate the selected Cloud device identity and organization on reconnect. A positive count alone cannot identify the intended participant. |
| Runtime and activation | Macro inventory, captured startup logs, runtime status reader | Separate saved active flags, initialization and a running runtime. Qualify live running evidence for both transports. The current relay does not admit the runtime status command. |
| Workspace State | DWS_State, Primary Room Controls, Node standby configuration | Read inactive state content only as needed, parse and discard it. Widget and standby reads need Cloud qualification. An indirect setting cannot overrule a conflicting state. |
| Peripheral migration | [Inventory parser](../../installer-site/src/device.js) and [Cloud inventory](../../installer-site/src/webex/peripheral-status.js) | Preserve branch completeness, identity, role and connection status. Missing status cannot establish connectivity. Missing inventory cannot establish departure. Reconcile separate camera and peripheral entries by identity. |
| Presenter Track, sharing, display and audio routing | Current deployment allowlists cover only some settings | Test each available read per release. Separate unsupported observations from transport failures. Bind any fallback to the precise Confirmable Check. Do not infer presentation status from call count. |

These source references describe the reviewed checkout. Missing entries in the relay are implementation gaps. Only a verified device and Webex response can establish release support.

## Records and transitions

Use these logical records so both workflows and simulation share one result model. Field names are illustrative.

| Record | Required contents |
| --- | --- |
| Installation | Versioned installation ID, creation and activity times, workflow, installer and runtime revisions, reviewed architecture, role identities, equipment, wiring reference, nonsecret options, deployment outcomes and warnings |
| Scenario | Stable occurrence ID, requested participating roles, expected state for every Codec, original Split Inventory and per-device migration expectations |
| Check | Matrix ID, scenario occurrence, relevant role or peripheral, applicability and reason, class, dependencies, expected result and allowed evidence source |
| Current result | Check key, observation time, outcome, evidence method, concise expected and observed values, affected workspace, current technician confirmation or sanitized notes, and cause when blocked |
| Live observations | Current operation identifier, sample time, source, identity, value, availability and failure reason. Keep transient transport details out of persistence. |

Each result key contains the installation, scenario occurrence, check ID and relevant subject. For example, the Split following Node 1 and the Split following Node 2 are separate results. A retry replaces only the affected result. A rejected or unresolved retry cannot leave a previous pass in force. Discard late responses from an old session, selection or operation. Preserve earlier valid completed scenarios when progressing to the next one.

| Event | Action and exit condition |
| --- | --- |
| Successful Deployment | Capture reviewed expectations and startup evidence before clearing secrets. Prepare the first recoverable record. Continue to readiness. |
| Readiness or setup | Verify idle Split and the complete baseline. Guide Primary Presenter Track and the walk test. Permit independent checks when another check is blocked. |
| Awaiting a technician action | Show the expected selection and controls. Start transition monitoring when initiated. Never issue Combine, Split or dial automatically. |
| Transition in progress | Poll without overlapping reads every five seconds initially. At the 180-second warning, extend the interval to ten seconds. Respect provider backoff. Stop at 300 seconds with pending evidence and recovery choices. A timer never grants a pass. |
| Expected state reached | Require correct roles and peripherals, then physical confirmations. After partial scenarios return to Split. After the all-rooms Combine perform applicable reinforcement and call checks before the final Split. |
| Interruption or contradiction | Pause dependent work. Show the affected role, expected and observed values, remedy and Check Again. A recheck makes fresh reads only. Use the Primary Navigator for recovery. Do not wait on failed media tests to offer safe Split recovery. |
| Call interrupted | Reconfirm participants, room membership, controls and camera default on the replacement call. Repeat interrupted or invalidated checks only. |
| Summary | Compute the outcome from the [completion rules](validation-matrix.md#completion-rules). Failed export keeps results available. Confirm Finish only after successful report generation or explicit decline. |

## Persistence and privacy

Follow the [retention policy](../post-deployment-validation.md#save-and-resume) and [resume decision](../adr/0005-resume-validation-without-redeployment.md). A browser store that survives tab closure is required. IndexedDB is a proposed implementation. Partition records by installation, environment and workflow. Validate schema, freshness and scope before use. Do not allow simultaneous stale writes from two tabs to overwrite newer results. Report inability to save and keep the current session usable. Do not promise successful recovery if the browser refuses storage.

- Save after each check and on Save and Exit. Clear the active session on exit. Refresh, expiry, sign-out or closing a tab retain only recoverable progress separately from existing Webex authorization. Enforce seven days of inactivity on read and cleanup. A background poll is not technician activity.
- Require authentication before revealing saved details. Compare roles, serials, deployed revision and live conditions before continuing. Stop on wrong scope. If conditions changed, invalidate only results dependent on those changes and explain what needs repeating. Never replace a reviewed baseline with an inconsistent observation.
- Use allowlisted values. Never persist passwords, PINs, tokens, meeting credentials, participant identities, raw device replies, macro source or unfiltered error text. Keep report preparation fields optional. Treat notes as untrusted input, limit them to reviewed content, and preview the sanitized report.
- Apply [report controls](../post-deployment-validation.md#customer-facing-information) to structured fields, notes and error details. Network details default off. Finish and confirmed Start over delete the affected record and release access without touching the deployed room. Save and Exit keeps the record. Simulated runs have separate storage and unmistakable labels throughout.
