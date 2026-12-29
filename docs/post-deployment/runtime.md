# Shared RoomOS runtime changes

This is the implementation contract for the Divisible Workspace Blueprint macros deployed by the web installer. The [validation matrix](validation-matrix.md) describes independent evidence the installer must obtain. No runtime changes ship with this specification.

## Ownership and compatibility

- [DWS_Core](../../macros/DWS_Core.js) on the Primary owns Workspace State, switch operations, cross-codec coordination, combined media and user controls. [DWS_Node](../../macros/DWS_Node.js) owns the local result for its role. No Node initiates a Combine or Split.
- Follow the [fresh installation scope](../native-libraries/README.md#installation-scope). The web installer stages the generated DWS_Config and DWS_State directly and verifies all codecs before activation. Keep generated records device-local.
- Keep RoomOS code self-contained in QuickJS with conservative ES6, local extensionless imports, and validated xAPI paths. No browser, Node.js or external packages in macros. Preserve supported platform and option checks. Check the complete source, imports, generated output and selected Cisco reference or hardware before changing any xAPI operation.
- Preserve the current room-network trust boundary. Use configured hosts, authenticated bounded calls, and link-local switch access through the Primary. Do not broaden certificate exceptions. Never log credentials, generated configuration, full request payloads or meeting data.

## Configuration and roles

In [installer planning](../../installer-site/src/plan.js), derive state independently for each Node, including controller ID, migrating scheduler ID when applicable, model, Software Experience and screen count. Test Node 2 with deliberately different identifiers from Node 1. Do not infer switch attachment from inventory order or device type alone. A directly paired scheduler must not hold up Combine.

Preserve current microphone sources, speaker and presentation wiring, Primary EQ eligibility and audio defaults. The web installer records the reviewed speaker layout and confidence outputs. Only add runtime fields when needed for behavior. Verify that fresh installation records identify the reviewed room membership.

## Transition lifecycle

| Step | Primary | Participating Node |
| --- | --- | --- |
| Prepare | Validate the Navigator action. Capture the previous and requested membership. Check affected identities, connectivity, calls and sharing again before committing. Distinguish unavailable from busy. | Remain in the current state until an authorized command arrives. |
| Coordinate | Apply the existing switch operation, require confirmed completion, notify the affected Nodes, persist the Primary state for recovery and apply local configuration in the established order. | Accept a valid current command, apply local media, UI, standby, pairing and state changes. Surface partial failures. |
| Observe | Compare fresh connected identities and final roles with expectations. Track missing, misplaced, disconnected and duplicate devices. Reconcile current membership after reconnect. | Confirm the local state, expected local devices and pairing. Report whether restoration is complete and identify failures. |
| Complete | Require confirmed dependent operations and observed results. Report an actionable failure or pending state until they agree. The installer independently verifies each Codec. | Return to independent use after Split. Acknowledge only the result actually observed. |

### Delivery and failure handling

- Combine targets only requested Nodes. Split targets the previous members. The reviewed [switch helper](../../macros/DWS_Core.js#L2448) sends a notification before state mutation and the [Split handler](../../macros/DWS_Core.js#L1328) also calls a membership-dependent helper after mutation. Consolidate delivery around the captured membership. Send one logical Combine or Split per affected Node. Test that each target receives the correct command even when only Node 2 participated.
- Replace [unbounded retries](../../macros/DWS_Core.js#L2335) and detached switch retries with awaited, bounded operations. A rejected request or unexpected response must propagate. Serialize transitions. Associate work with the current operation and cancel obsolete retries and timers. Reject stale or replayed state changes at the receiving side. Validate any message version change against both deployment paths.
- If only part of an operation succeeds, distinguish last requested, saved and observed state. Show affected roles and the failed operation. Refuse further normal transitions while inconsistent. Keep technician-led recovery available through Primary Room Controls once idle. Never assume a timeout means a change succeeded or automatically invert an operation. Reconcile after restart before reporting success.
- The installer’s 180 and 300 second thresholds govern observation only. Runtime request limits must be finite, tested under delay and cancellation, and independent of user retries. A Check Again read must not reissue device commands.

### Pairing and restoration

Register listeners once, read initial connected inventory, reconcile changes after subscriptions and reconnects, and remove stale timers or listeners. [Current Combine progress](../../macros/DWS_Core.js#L2031) counts discovery events. Treat discovery, configuration request and verified pairing as distinct observations. Remove a disconnected device from progress. Compare serials and IDs by origin and role. Verify the returned role for Controller and scheduling panels, including differences in reported device types across releases.

Use the [migration rules](../post-deployment-validation.md#combine-and-split-validation). For Teams, keep the Controller local, verify the combined experience restricts independent operation and restore normal use after Split. Keep standalone schedulers independent. Observe device return on Split in place of [timer-only completion](../../macros/DWS_Core.js#L2302). Keep nonparticipating Nodes independent throughout.

## Presenter Track and camera controls

1. Implement [dynamic refresh](../adr/0006-refresh-presenter-track-in-the-primary-runtime.md) on the Primary. Read initial availability, current connector and detection. Refresh when setup completes, the assignment changes, or the camera disconnects and returns. Qualify event support on each release. If events are insufficient, bound rereads at the relevant use points. Guard against old asynchronous results and duplicate subscriptions.
2. Clear invalid camera references and detection state on loss. Do not send an undefined connector or silently certify a substitute view. Show an actionable setup or availability message and keep any fallback restricted to participating rooms. Verify late setup repeatedly without reboot, macro restart or redeployment.
3. Share one composition rule between [Cisco Rooms](../../macros/DWS_Core.js#L550) and [Teams](../../macros/DWS_Core.js#L888). In the current wiring the Primary audience input is 1, Node 1 is 2, and Node 2 is 3. Combined Node2 must select 1 and 3. Append or include the validated Primary Presenter Camera only for Rooms and Presenter. Apply the [membership table](../post-deployment-validation.md#camera-mode-changes-in-the-primary-runtime) to all fixed views and fallback paths. Test manual source isolation as well.
4. Initialize automation from the configured default for each real combined call. Keep the active control selection in sync across both experiences. Ignore remote administration as a test call. During fixed views suspend automatic switching. Stop persistent tracking where inappropriate. At hangup clear timers, source history, composition and temporary overrides, return to the Primary audience input and restore the next call’s default.
5. Preserve [audio-zone monitoring](../../macros/DWS_Audio.js), audience/presenter separation, hold behavior and the None case. Verify presenter-dependent actions only with an assigned source. Recheck physical results after enabling automation again.

## Media and diagnostic limits

Verify [Node matrix routing and reset](../../macros/DWS_Node.js#L375), the original audio and presentation inputs, Primary Output Delay on Combine and its removal on Split. A connection or saved configuration does not establish intelligible audio, a correct picture or actual reinforcement. Retain the manual technician checks. No installer live level monitor, trigger tuning, calibration writes or Post Deployment switch inspection.

Use existing evidence first. If a new runtime diagnostic is essential, define its exact fields, role, read access, freshness, errors and compatibility test in PD-01 before implementing it. Never add an arbitrary remote command interface. Require [hardware acceptance](test-plan.md#hardware-acceptance) for timing, event availability, restoration, video composition and cross-codec behavior.
