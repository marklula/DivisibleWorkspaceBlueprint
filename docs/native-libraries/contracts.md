# Divisible Workspace Blueprint runtime and installer contracts

These are implementation targets for the [migration tracker](README.md). Use the [architecture decision](../adr/0009-native-roomos-libraries.md) for the choice of native libraries.

## Runtime inventory

| Codec | Active Blueprint entry | Inactive release libraries | Generated inactive files | Final stored total |
|---|---|---|---|---|
| Primary | `DWS_Core` | The eight extractions below plus `DWS_Audio` and `DWS_Images` | `DWS_Config` and `DWS_State` | 13 |
| Each Node | `DWS_Node` | None | Its own `DWS_State` | 2 |

The target has 12 distinct source files and 15 saved Blueprint macros across Two-Way or 17 across Three-Way. Count one active Blueprint macro per codec. Preserve unrelated macros. Treat temporary `DWS_Validate_<id>` jobs and their `_Result` files separately and verify cleanup. The [web installer](../../installer-site/src/plan.js) generates the initial configuration and Split state for each fresh installation. Keep generated files device-local.

## Primary ownership

Start with [DWS_Core.js](../../macros/DWS_Core.js). Keep `init`, `startVerifiedWorkspace`, `restoreWorkspace`, `handleCallStatus`, `startCallSetup`, the settings session and event dispatch in Core. Core owns the lifetime of one instance of each service. The [Node](../../macros/DWS_Node.js) retains local routing, standby, pairing, state and command handling.

| Proposed library | Current functions or data to locate | Interface and ownership |
|---|---|---|
| `DWS_Communication` | `readNodeStatus`, `readNodeXML`, `readXMLRecords`, `nodeActivity`, `sendMessage`, `waitForNode` | Validate hosts, bound authenticated requests, parse DWS4 receipts and distinguish uncertain delivery from explicit failure. Workspace decides whether to proceed. |
| `DWS_Switch` | `DWS_SWITCH_PORTS`, `vlanGroups`, `buildVlanPayload`, `inspectVLANs`, `setVLANs`, `registerLinkLocal` | Build and verify port groups. Request fresh authorization from Workspace immediately before every PATCH. Retry only after readback confirms every previous VLAN. |
| `DWS_Storage` | `configurationSource`, `stateSource`, `saveGeneratedMacro` | Serialize, validate and verify generated records. Callers choose when to checkpoint and commit. |
| `DWS_Peripherals` | `expectedPeripherals`, `usableInventory`, `navigatorVerified`, `checkMigration` | Separate inventory reads from repair commands. Require two fresh stable observations. Keep Check Again read-only where verification alone is requested. |
| `DWS_UI` | `workspacePanel`, `savePanel`, `verifyWidgets`, `callPanels` | Render from supplied state, escape aliases and verify panel and widget state. Preserve per-call IDs. Move selection changes out of rendering. |
| `DWS_AudioRouting` | `queueAudio`, `routeHDMI`, `reconcileReinforcement`, `setPrimaryDelay`, `setupCallMonitoring`, `setMicrophone` | Serialize once per operation. Keep group 416 to output 2 and HDMI 905 routing scoped to owned connections. Use [SAM](../../macros/DWS_Audio.js) for zone monitoring. |
| `DWS_Camera` | `guardManualSource`, `applyCameraSelection`, `handleSAMEvents`, `guardPendingCamera` | Own camera revisions, source isolation and Presenter Track. Invalidate stale selections immediately, even while Workspace is waiting. |
| `DWS_Workspace` | `activeTransition`, `participatingNodes`, `executeTransition`, `checkNodes`, `finishMigration` | Own selection, transition lock, participation, retry decisions, checkpoints, cancellation and recovery. Publish state to Core. |

Core constructs services using factories such as `createWorkspace`. Pass narrow operations, configuration and xAPI dependencies explicitly. Libraries must never import Core. Route SAM events through a callback to Camera. Keep call generations in Core and check them after asynchronous work before updating the current call. Use flat, extensionless `./DWS_…` imports, conservative QuickJS-compatible ES6 and side-effect-free library imports. Register each listener once and identify who cancels its timers and subscriptions.

Preserve the order of a user-initiated transition. Check idle and sharing status, prepare selected Nodes, persist the Switch checkpoint, verify VLANs, verify Node changes, then finish Primary migration and local restoration. Keep Switch, Nodes and Primary recovery phases distinct. A timeout after Apply requires receipt reconciliation before any retry. Keep the last completed state separate from pending work. Exercise each interruption in [verification](verification.md#runtime-regressions).

## Function notation and comments

Apply the standard to each moved or changed function. Keep existing public identifiers stable. Use verb-object names for actions, `is`, `has` or `can` for predicates and `create…` for factories. Document module purpose, state ownership and public exports once. Use JSDoc for functions, owned state and shared records. Give parameters and return values explicit types. Record units, resolved values, expected failure results, thrown errors and any required sequencing. Link verified xAPI paths to their RoomOS reference pages using `@roomosxapi`.

For example, a proposed readback classifier could use the following contract.

```js
/**
 * Compare every requested port with its previous and target VLAN.
 * Only a complete previous match permits another authorized write.
 * @param {PortReading[]} readings - Fresh switch observations.
 * @param {PortGroup[]} groups - Requested ports and VLANs.
 * @returns {'target'|'previous'|'unknown'} Missing or mixed readings are unknown.
 */
```

Define shared record types once in their owning library. Use inline comments to explain ordering, stale completion guards and recovery decisions. Keep tests independent of comment text.

## Package contract

The [release manifest](../../macros/manifest.json) declares the current sources. The [installer policy](../../installer-site/src/runtime-package.js) accepts schema 1, installer contract 1 and protocol `DWS4`. Each release lists only the files it contains.

- **Inventory.** Each file has its saved `name`, matching flat `file` with a `.js` extension, `role`, boolean `entry` and exact static `imports`. Core and Node are the only entries. The generated list belongs to each role and stays device-local. Imports use `xapi` or extensionless `./DWS_…` paths. Use identifiers for named imports and exports. The installer verifies the reachable graph, syntax and named or default bindings without executing downloaded code. Libraries cannot import entries or generated records.
- **Release layout.** Publish the matching installer, required `macros/manifest.json` and all declared sources together. Keep every source directly in `macros/`. Stop before writes if the manifest is missing, malformed or incompatible, or if any source fails verification.
- **Source.** [GitHub loading](../../installer-site/src/macro-source.js) resolves main once and retains only a validated manifest on partial retries. The [hosted build](../../installer-site/vite.config.js) records a digest of the manifest and all declared sources from its checkout. Deployment must match that digest before planning. The [local server](../../installer-site/server/local-installer.mjs) hashes the decoded manifest text and all declared sources together. The installer checks that digest and retains the immutable package for retries. The codec connection workflow is independent of package origin.
- **Planning.** [Room planning](../../installer-site/src/plan.js) writes the resolved revision into the Primary configuration and Node state. Generate fresh Split records with the declared `switchTypes`, named screens and `experiences` (`cisco` with optional `mtr`). The software flags describe code paths only. Hardware qualification remains separate.

## Deployment and recovery

- **Preflight.** In [deploy.js](../../installer-site/src/deploy.js) and [capacity.js](../../installer-site/src/capacity.js), check all codec identities, calls, prerequisites, inventory conflicts and peak and final storage. Include unrelated macros and temporary work in the current installer limits of 10 active macros and 2 MiB of UTF-8 source per codec.
- **Permissions.** The [Webex relay](../../installer-site/server/webex-local.mjs) uses the [installer policy](../../installer-site/src/runtime-package.js) for permitted Save names. Only Core and Node can be activated as permanent entries. Keep temporary validation permissions separate. Cloud Workflow uses Webex exclusively. Local Workflow uses direct codec sessions.
- **Staging.** Stage the Primary first, then all required Nodes. Save dependencies before their consumers. Disable overwrite for new files. Read back each source and inactive flag immediately. After the final save, recheck every codec’s inventory, sources and inactive flags before activating anything. Report the failing codec, phase and filename in [deployment-progress.js](../../installer-site/src/deployment-progress.js).
- **Startup.** Activate, restart and verify Node 1, then Node 2 when present, then the Primary. Recheck the complete active inventory. Extend [deployment-evidence.js](../../installer-site/src/deployment-evidence.js) with fresh, ordered, entry-attributed readiness evidence. Require final Node status publication and functioning Primary camera safeguards, controls and listeners.
- **Retry.** In [workflow.js](../../installer-site/src/workflow.js), retain per-serial evidence of writes and activation in the current session. Reconcile interrupted saves against that evidence. Recheck an owned file immediately before overwriting it. Require matching immutable sources and verified generated records, including completed Split with no outstanding transition, before restaging work from this attempt. Stop on unexplained drift or ownership loss. Restart Deployment from preflight.
- **Post Deployment.** Use the role inventory in [installation.js](../../installer-site/src/validation/installation.js) and [qualify-readings.mjs](../../installer-site/scripts/qualify-readings.mjs). Compare every immutable fingerprint and active flag. Check generated state and configuration separately. Resume validation without deployment writes. Keep credentials, generated source and customer identifiers out of reports and repository evidence.
