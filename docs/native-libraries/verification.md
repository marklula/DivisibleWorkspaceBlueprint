# Divisible Workspace Blueprint migration verification

Use this record with the [migration tracker](README.md) and [contracts](contracts.md). Update the tracker with results for each step. Keep fixtures and evidence free of secrets, customer data and generated configuration.

## Baseline

At `6ce29a6`, the 12 focused test files below passed 406 tests on the local checkout. Syntax checks passed for Core, Node, Audio, Images and Validation. These results cover the current implementation. The modular release has yet to be built or tested.

Exploratory local checks identified the following cases to reproduce as automated tests. The 406 tests above do not establish coverage of these cases.

| Probe | Observed behavior | Required regression check |
|---|---|---|
| Substitute a synthetic 12-source package for the four-source package | The loader rejected it. The Webex relay rejected Save for all eight new library names. | Accept the validated package and exact Save names. Keep library activation forbidden. |
| Move the switch table out of Core | The installer inferred zero switch keys instead of four. | Compare metadata with all actual switch keys and the generated configuration. |
| Leave an active Primary library on a Node | The role-specific conflict check could miss it. | Check every Blueprint name against the intended role, including files outside that role’s plan. |
| Pause Primary camera recovery or fail Node initialization after early startup logs | The log pair could satisfy startup verification prematurely. | Require positive completion evidence from the current start. |
| Retry with a saved Split label and pending work | The state label could permit overwriting a recovery checkpoint. | Block replacement until the full record and session ownership are verified. |

## Local checks

Run from the repository root with Bash or Zsh. Extend the syntax list and test selections as libraries land.

```sh
for file in macros/DWS_{Core,Communication,Switch,Storage,Peripherals,UI,AudioRouting,Camera,Workspace,Node,Audio,Images,Validation}.js
do
  node --input-type=module --check < "$file" || exit 1
done

cd installer-site
node --test test/{workspace-writes,audio-monitor,macro-images,webex-catalyst}.test.js
node --test test/{macro-source,plan,deploy,workflow-evidence,webex-deployment,installer-validation,qualification,qualification-lab,local-macros,simulator,device,webex-accounts}.test.js
node scripts/check-hosted-package.mjs
```

### N01 simulation

At `0aff9fc` the original 406 focused tests passed. With N01, the five syntax checks above passed, the two focused runs passed 369 and 53 tests, and `npm test` passed 475 tests on Node.js 24.14.0. Run `npm ci` in `installer-site` after updating the lockfile. To repeat the measurements there, run `node --test --test-name-pattern=N01 test/workspace-writes.test.js`.

The [fixture](../../installer-site/test/fixtures/native-package.js) reads the four production sources unchanged. In memory it moves the actual switch table into `DWS_Switch` and adds seven placeholder factories. The [test loader](../../installer-site/test/fixtures/roomos-runtime.js) uses Acorn and an isolated Node.js VM to link the static named and default imports used here before evaluating any module. It shares each library within one startup and resets its state on restart. Reboot and package tests run the full entry. Focused transition tests invoke Core functions directly.

- [Workspace tests](../../installer-site/test/workspace-writes.test.js) ran the control through simulated Deployment in both topologies. They staged the synthetic package directly with generated Split records on a Three-Way Primary and both Nodes. Moving the startup comment left Core logs and xAPI calls unchanged. Missing Camera, Config or Node State and a missing transitive export stopped startup before any xAPI calls.
- Paused Primary camera recovery and rejected final Node status publication both produced the original startup log pair. The harness withheld readiness in each case. The installer still accepts this evidence. The browser simulator uses placeholder sources and scripted logs with an inventory check.
- [Loader tests](../../installer-site/test/macro-source.test.js) reproduced rejection of twelve saved sources for local and pinned main revisions. Moving the table reduced detected switch keys from four to zero. The Three-Way fixture generated `C9K-12P` instead of `12 Port`. The [Webex relay test](../../installer-site/test/webex-deployment.test.js) reproduced Save and Activate rejection for all eight new names. Keep activation forbidden when adding Save permission.

Deployment used simulated Codec Pro G2 devices, RoomOS 27.1.1, Cisco Rooms and C9200CX-8P or C9200CX-12P switches. Runtime measurements used simulated Codec Pro devices. No actual registration, RoomOS version, IOS XE version or physical wiring was verified.

### N02 package verification

The five syntax checks passed on the production macros. On Node.js 24.14.0, the two focused runs passed 370 and 64 tests. The full installer suite passed 487 tests and the production build succeeded. The running localhost installer returned HTTP 200 and served the four declared sources with a matching digest.

- [Source tests](../../installer-site/test/macro-source.test.js) checked the required manifest and synthetic inventories through twelve sources. They covered missing manifests, incompatible installer contracts, invalid paths, incorrect roles, cycles, missing exports, mixed revisions and interrupted downloads. [Local tests](../../installer-site/test/local-macros.test.js) verified revision changes after editing either metadata or one library, and reuse of the original snapshot during retry.
- [Planning tests](../../installer-site/test/plan.test.js) checked all four switch keys against generated settings. [Entry tests](../../installer-site/test/workspace-writes.test.js) started the four- and twelve-source fixtures with single and dual screens in Two-Way and Three-Way simulations for both software modes. The N01 simulation assumptions apply. These tests establish no hardware or registration support.
- Startup rejected obsolete switch keys, numeric Node screens and missing Software Experience or Primary reinforcement settings. Web installer tests verified distinct Controller and scheduler assignments for each Node and blocked an unexpected active Blueprint macro before writes.
- [Deployment tests](../../installer-site/test/deploy.test.js) confirmed the declared four-source package still deploys in both topologies. Invalid and expanded packages stopped before opening codec sessions in both workflow modes. [N03](#n03-inactive-staging) replaced that guard with verified staging and exact relay permissions.

### N01 and N02 scope review

Reviewed the [installation scope](README.md#installation-scope) against the changes from `0aff9fc` through `f097e3e`. The web installer generates fresh Split records in both workflows. Synthetic packages test the migration in memory. They are never offered as installation choices.

- **N01.** Repeated the Two-Way and Three-Way startup tests and reproduced every [command count](#efficiency-measurements). Both the test loader and installer reject quoted module bindings before evaluation or planning.
- **N02.** The [hosted build check](../../installer-site/scripts/check-hosted-package.mjs) used the production Vite configuration with simulated GitHub responses. It accepted the matching package and rejected a change to the manifest or any individual source. A new run rejected a supplied revision. A malformed manifest could be fetched again at the same commit. Validated snapshots stayed fixed for retries.
- **Results.** On Node.js 24.14.0 the five syntax checks, 370 runtime checks, 67 installer checks, 490 full-suite tests, separate hosted build check and production build passed. Physical qualification remains open.
- **Documentation.** The installer Home page embeds the root README. Its retired installation and guide references remain for manual editing by the maintainer.

### N03 inactive staging

On Node.js 24.14.0 the five syntax checks, 372 runtime checks, 104 installer checks, 501 full-suite tests, separate hosted package check and production build passed. The local installer and simulator manifest returned HTTP 200. The four production sources matched the local revision. The twelve-source package remains a test fixture.

- [Local](../../installer-site/test/simulator.test.js) and [mock Webex](../../installer-site/test/webex-deployment.test.js) each interrupted every save acknowledgement, immediate readback and final readback. Each workflow stopped before activation in 45 Two-Way and 51 Three-Way runs. Progress identified the codec, phase and filename. The relay allowed all eight new library names for Save and refused activation for each.
- [Deployment tests](../../installer-site/test/deploy.test.js) checked dependency order, generated records, wrong roles, duplicates, unknown files and changes after earlier readbacks. Fresh saves use `Overwrite=False` from the [Cisco Macro Save command](https://www.cisco.com/c/dam/en/us/td/docs/telepresence/endpoint/roomos-1114/api-reference-guide-roomos-1114.pdf#page=337). Same-session retries reconciled a lost response with the file either present or absent. A different session or changed library blocked replacement, including a change after preflight.
- [Capacity tests](../../installer-site/test/workflow-evidence.test.js) passed at 10 active macros and 2 MiB of UTF-8 source per codec and blocked one additional active macro or byte. They covered an intermediate storage peak and preserved unrelated files. [Webex validation](../../installer-site/test/webex-catalyst.test.js) checked temporary helper capacity separately before upload. The installer reserves 1 KiB for result metadata plus twice the 32 KiB response limit per Catalyst read or six times the 4 KiB limit per peer for escaped text.
- [Simulated entry startup](../../installer-site/test/workspace-writes.test.js) used the real Core and Node entries. The additional room-wide check doubles the [N01 readbacks](#efficiency-measurements) for the same files. Two-Way and Three-Way used 7 and 9 saves with 14 and 18 readbacks for the control, then 15 and 17 saves with 30 and 34 readbacks for the expanded fixture.

Deployment simulated Codec Pro G2, RoomOS 27.1.1, Cisco Rooms and C9200CX-8P (Two-Way) or C9200CX-12P (Three-Way), with IOS XE 17.15 fixtures. No physical codec, switch, wiring, registration or live Webex session was verified. Confirm inactive Save, overwrite refusal, helper storage, cleanup and restart on hardware. The installer still uses two early startup messages. N04 must verify completion and package ownership after activation.

### N04 activation and readiness

On Node.js 24.14.0 the five syntax checks, 374 runtime checks, 112 installer checks, 511 full-suite tests, hosted package check and production build passed. The local installer, simulator and macro endpoint returned HTTP 200. All four served sources and the revision matched the checkout.

- [Entry tests](../../installer-site/test/workspace-writes.test.js) withheld readiness for paused camera recovery, missing Primary panels, failed Split display and rejected, missing, duplicate or stale Node status. Core reports readiness after camera verification, control readback and listener registration. Each Node checks its published `DWS4:Idle:Split` widget. The [installer](../../installer-site/src/deployment-evidence.js) requires the latest start and a later readiness message from the exact entry after the offset captured between activation and restart.
- [Deployment](../../installer-site/test/deploy.test.js) verified every source and flag after restart before advancing to the next codec. Two-Way and Three-Way used 21 and 27 readbacks for the production package and 45 and 51 for the expanded fixture. The [interruption matrix](../../installer-site/test/fixtures/staging.js) stopped before activation delivery, after delivery and after restart on every codec. In each workflow the six Two-Way and nine Three-Way interruptions blocked a new session and allowed the original session to restart from preflight. A changed Camera library blocked startup and retry. Separate cases covered lost deactivation replies, changed serials, unexpected inactivity and pending Split records.
- [Post Deployment](../../installer-site/test/installer-validation.test.js) detected removal, activation and modification of each of ten Primary libraries across both topologies and both workflows. All 120 cases passed a fresh read after the fixture was restored. Generated configuration, Node assignments and completed Split state were checked separately. The [qualification probe](../post-deployment/qualification.md#reproduce-and-record) compares the same fingerprints without exporting macro bodies.

The [N03 simulation assumptions](#n03-inactive-staging) apply. The [Cisco macro commands](https://www.cisco.com/c/dam/en/us/td/docs/telepresence/endpoint/roomos-2602/api-reference-guide-roomos-2602.pdf#page=359) and [widget status fields](https://www.cisco.com/c/dam/en/us/td/docs/telepresence/endpoint/roomos-1114/api-reference-guide-roomos-1114.pdf#page=533) informed the checks. Verify actual log attribution, offset continuity, restart timing, hidden widget readback, Room Navigator controls and interrupted retries on hardware and live Webex. No physical wiring, registration or release was qualified. The older Primary and Node deployment plans describe the former log pairs. The installation PDFs describe a manual workflow outside the [current installation scope](README.md#installation-scope).

### N05 communication

The first step moved host validation, authenticated Node XML reads, DWS4 status receipts, and the XML record parser into `DWS_Communication`. The second moved call/sharing activity reads, bounded `/putxml` delivery and explicit receipt classification. Core still owns transition decisions, retry timing, and session retention. Node identity and session receipts remain required for Prepare and Control messages. `readXMLRecords` is shared by Node status and peripheral inventory checks.

On Node.js 24.24.0, syntax checks passed for Core, Communication, Node, Audio and Images. All 511 installer tests passed, including the workspace transition simulations and package/load/deployment tests for the five-source production package and twelve-source synthetic package. The RoomOS [HttpClient Get](https://roomos.cisco.com/xapi/Command.HttpClient.Get/) and [HttpClient Post](https://roomos.cisco.com/xapi/Command.HttpClient.Post/) references confirm the parameter shapes used for bounded authenticated reads and multiline XML posts. N05 changed no retry policy or authorization scope.

No RoomOS or physical-device test was performed. Live Webex was not exercised. The local installer was not running; `npm` is unavailable in this environment, and invoking Vite directly failed because the installed Rolldown native binding has an invalid macOS code signature. The production build and hosted package check therefore remain unverified here. Confirm HttpClient availability, authenticated Node reads, XML behavior, message receipts and Two-Way/Three-Way transitions on supported codecs before release.

### N06 switch

The Primary loads [DWS_Switch](../../macros/DWS_Switch.js) as an inactive dependency. It owns the port groups, RESTCONF payloads, readback and switch registration. Core retains the reporting timer, checkpoint and transition decisions. Before every PATCH, Core rechecks the Primary and participating Nodes for calls and sharing, verifies the camera and dispatches the write immediately after the final revision checks.

- [Workspace simulations](../../installer-site/test/workspace-writes.test.js) exercised 26 Combine and Split cases across 8, 12, 24 and 48 ports. A lost reply with complete target readback allowed Apply without another PATCH. Only complete previous membership permitted a retry. Mixed, missing, duplicate, malformed or unreadable results held the Switch checkpoint. Activity on the Primary or either Node blocked the third attempt. Reporting repeated after five minutes with a 330-second heartbeat timeout.
- All 19 Catalyst templates and 21 wiring connection schedules matched the room VLAN blocks and fixed codec ports. The older [switch guidance](../../agents/skills/switch-config.md) still names Core and omits the 48-port map. The release manifest and extracted table use the four installer keys.
- The [installer matrix](#installer-matrix) crossed both topologies and workflows with the local loader, simulated pinned main and expanded inventory. All three used the real switch source. The six-source release required 9 saves in Two-Way and 11 in Three-Way. Across the three inputs, 432 staging interruptions stopped before activation, 90 interrupted starts exercised retry ownership and 216 library faults failed Post Deployment checks. A changed switch library blocked startup verification and restaging.

On Node.js 24.24.0, all seven syntax checks, 378 runtime checks, 116 installer checks, 519 full-suite tests, the hosted package check and production build passed. The localhost installer served all six checkout sources byte for byte. The [RoomOS API guide](https://www.cisco.com/c/dam/en/us/td/docs/telepresence/endpoint/roomos-2602/api-reference-guide-roomos-2602.pdf#page=353) documents HttpClient Get and multiline Patch, with Peripherals Connect and HeartBeat on pages 369–370. The IOS XE 17.15.1 [switch](https://github.com/YangModels/yang/blob/main/vendor/cisco/xe/17151/Cisco-IOS-XE-switch.yang) and [inventory](https://github.com/YangModels/yang/blob/main/vendor/cisco/xe/17151/Cisco-IOS-XE-device-hardware-oper.yang) models describe the access VLAN and hardware fields.

Simulations used Codec Pro and Codec Pro G2 fixtures, RoomOS 27.1.1 deployment data and IOS XE 17.15 switch fixtures. No live Webex session, registration, physical wiring or device behavior was verified. Confirm inactive imports, Control Hub reporting, actual Catalyst readback after lost replies and partial changes, and restart recovery in both topologies on [target hardware](#device-qualification).

### N07 storage and peripherals

[Storage](../../macros/DWS_Storage.js) now generates and saves the Primary configuration and state. Core chooses when to checkpoint, reveal, commit and apply settings. The [workspace simulations](../../installer-site/test/workspace-writes.test.js) reloaded installer settings, including escaped aliases, after saving edits in Two-Way and Three-Way. Existing restart cases exercised Switch, Nodes, Primary, finalizing and completed records. All eight syntax checks, 380 runtime checks and 116 installer checks passed on Node.js 24.24.0. The seven-source release required 10 and 12 saves respectively. The [N06 assumptions](#n06-switch) apply. Physical verification remains open.

Storage now validates settings and checkpoint structure before Save. Core still checks recovered scope against the installation. After each successful Primary Save, one [Macro Get](https://www.cisco.com/c/dam/en/us/td/docs/telepresence/endpoint/roomos-2602/api-reference-guide-roomos-2602.pdf#page=360) must return a single matching name, inactive flag and exact source. Missing, duplicate, changed, active, misnamed, rejected and error responses blocked PATCH or Apply in 14 cases without replaying Save. Unconfirmed settings stayed unapplied. All eight syntax checks, 383 runtime checks and 116 installer checks passed. Verify exact source and flag readback on RoomOS, including after interrupted saves.

[Peripherals](../../macros/DWS_Peripherals.js) reads the participating inventories and uses the XML parser from Communication. Only active polling can configure a uniquely identified Navigator on the Primary during Combine. Check Again, final verification and Retry Controls use the read-only operation. Core owns the timer, the three-minute Split pause and the two consecutive observations during polling. The Node still owns local restoration. The [RoomOS API guide](https://www.cisco.com/c/dam/en/us/td/docs/telepresence/endpoint/roomos-2602/api-reference-guide-roomos-2602.pdf#page=374) describes TouchPanel Configure and the [TouchPanels profile](https://www.cisco.com/c/dam/en/us/td/docs/telepresence/endpoint/roomos-2602/api-reference-guide-roomos-2602.pdf#page=168).

All nine syntax checks, 386 runtime checks, 116 installer checks, 527 full-suite tests and the hosted package check passed. Four fresh reads of incorrect Controller and Scheduler roles issued no repairs. Active polling corrected both and waited for two new observations. A late role change blocked final verification and Retry Controls without a corrective write. The eight-source release required 11 saves in Two-Way and 13 in Three-Way.

After a failed peripheral check, Retry Controls could complete with one good observation even when the next inventory lacked the Navigator. It now requires two consecutive fresh reads after that failure. The simulation held the staged record through a good read followed by a missing Navigator and completed after two good reads without another PATCH, Apply or role change. Only active polling updates the three-attempt limit and 15-second cooldown.

Final verification on Node.js 24.24.0 passed all nine syntax checks, 388 runtime checks, 116 installer checks, 529 full-suite tests, the hosted package check and production build. The localhost installer, simulator and macro endpoint returned HTTP 200. All eight sources and the revision matched the checkout.

The simulations used Codec Pro and Codec Pro G2 fixtures, RoomOS 27.1.1 deployment data and IOS XE 17.15 switch fixtures. The root README still describes configuration on every codec. The installer generates `DWS_Config` only for the Primary. No actual registration, live Webex session, RoomOS device, Catalyst or physical wiring was verified. On [target hardware](#device-qualification), verify inactive imports, Save and Get fidelity, restart during staging and reveal, late Navigator roles, Minimum1 restoration and read-only recovery in both topologies.

### N08 UI

A [Three-Way simulation](../../installer-site/test/workspace-writes.test.js) reproduced a selection reset during hidden Split staging. Core now clears both Node selections when Split completes. A failed reveal preserved the selection through Retry Controls. After completion, Combine required a new selection. All nine syntax checks, 389 runtime checks and 116 installer checks passed on Node.js 24.24.0. The [N07 simulation assumptions](#n07-storage-and-peripherals) apply.

[DWS_UI](../../macros/DWS_UI.js) loads the icons from `DWS_Images` and owns panel rendering, widget readback and call control availability. Core retains event dispatch, settings sessions, call identity and the audio queue. All 19 XML template literals matched the previous Core source. The [RoomOS API guide](https://www.cisco.com/c/dam/en/us/td/docs/telepresence/endpoint/roomos-2602/api-reference-guide-roomos-2602.pdf#page=411) describes the extension commands on pages 411–415 and widget status on pages 589–590.

- Missing UI or Images blocked entry evaluation. The [installer matrix](#installer-matrix) exercised the nine-source release and the expanded fixture. Two-Way required 12 saves and 36 readbacks, Three-Way 14 saves and 42 readbacks.
- Hidden staging rejected duplicate panels, incorrect visibility and missing widgets after three reads without repeating Save. Escaped aliases could not add widgets. A delayed successful panel read from a closed settings session issued no writes to a later draft.
- Consecutive calls rejected stale panel and widget events. Hangup removed the current controls even without a readable inventory. The [N01 call fixture](#efficiency-measurements) retained eight panel saves and eleven extension lists.

All ten syntax checks, 394 runtime checks, 116 installer checks and 535 full-suite tests passed on Node.js 24.24.0. The hosted package check and production build passed on Node.js 24.14.0. The localhost installer, simulator and macro endpoint returned HTTP 200. All nine sources, the manifest and the revision matched the checkout.

The root README and manual installation PDFs predate this library inventory. Use the [matched web installer](README.md#installation-scope). No registration, live Webex session, RoomOS device, Catalyst or physical wiring was verified. On [target hardware](#device-qualification) in both topologies, verify inactive imports after restart, Room Navigator icons and aliases, hidden controls and reveal retries, successive calls, controller identity, settings expiry and relock.

### N09 audio routing and camera

[Audio Routing](../../macros/DWS_AudioRouting.js) owns the Primary queue, connector and reinforcement changes, output delay and SAM recovery. Core serializes settings persistence and application together. [Workspace simulations](../../installer-site/test/workspace-writes.test.js) delayed a real SAM meter restart through a queued audience mute, hangup and another call. The next call retained one Ethernet listener, both zones and the presenter on group 416. Stale activity produced no source writes. Hangup balanced meter starts and stops. Missing Audio Routing or SAM blocked startup.

On Node.js 24.24.0 all eleven syntax checks, 397 runtime checks, 116 installer checks, 538 full-suite tests, the hosted package check and production build passed. The ten-source release required 13 saves in Two-Way and 15 in Three-Way. The [RoomOS API guide](https://www.cisco.com/c/dam/en/us/td/docs/telepresence/endpoint/roomos-2602/api-reference-guide-roomos-2602.pdf#page=288) describes audio group commands on pages 288–298, connector and gain status on pages 465–474 and output delays on pages 83–93. The [N07 simulation assumptions](#n07-storage-and-peripherals) apply. Verify meter lifecycle, HDMI 1 ownership, output delay, mute, gain and local and far-end audio on hardware.

[Camera](../../macros/DWS_Camera.js) owns source isolation, presenter discovery, fixed views, tracking and voice activity. Core retains call generations, deferred choices, setup and resume. While real SAM was waiting for Ethernet stream inventory in Two-Way and Three-Way, a reserved source and a lost presenter each triggered an immediate correction to input 1. Both runs completed with one PATCH and one Apply. A connector change from 4 to 5 during tracking blocked the old SAM selection. A separate probe changing back to 4 before the reply exposed a stale source write.

All twelve syntax checks, 399 runtime checks, 116 installer checks, 540 full-suite tests, the hosted package check and production build passed on Node.js 24.24.0. The eleven-source release required 14 saves in Two-Way and 16 in Three-Way. The [RoomOS API guide](https://www.cisco.com/c/dam/en/us/td/docs/telepresence/endpoint/roomos-2602/api-reference-guide-roomos-2602.pdf#page=331) covers tracking commands on pages 331–334, source selection on page 434, Presenter Track status on pages 490–491 and main source status on page 600.

With two SAM observations and delayed tracking, a change from connector 4 to 5 allowed the queued tracking command to run. Returning to 4 before the reply also allowed two stale source writes. Both regression tests failed before the fix. Camera now checks the presenter revision and live activity before dispatching queued tracking, selecting a source and recording the view. Neither stale observation selected a source. Fresh activity selected the current presenter in both cases.

Final verification on Node.js 24.24.0 passed all twelve syntax checks, 400 runtime checks, 116 installer checks, 541 full-suite tests, the hosted package check and production build. The local installer, simulator and macro endpoint returned HTTP 200. All eleven sources, the manifest and the revision matched the checkout.

Simulations used Codec Pro and Codec Pro G2 fixtures, RoomOS 27.1.1 deployment data and IOS XE 17.15 switch fixtures. The root README and manual installation PDFs predate the current inventory. Use the [matched web installer](README.md#installation-scope). No registration, live Webex session, RoomOS device, Catalyst or wiring was verified. In both topologies on [target hardware](#device-qualification), check inactive imports after restart, presenter loss and return, fixed and automated views at the far end, isolation during interrupted transitions and rapid calls with microphone and reinforcement changes.

Separate probes at `6709332` reproduced three observations from the [runtime regressions](#runtime-regressions). These are open investigations, outside the file moves.

- A Node starting in completed Split with one active call reset matrix outputs 1 and 3 for Single Display and 1, 2 and 3 for Dual Display. The idle guard covers interrupted recovery. Check live display impact before changing ordinary Node startup.
- In Combined Node1 on Three-Way, a failed All Rooms Equal command followed by a failed input 1 rollback left the simulated source Composed with no verified mode. The status alone cannot establish which cameras are visible. Verify the far-end image and recovery on hardware.
- Requesting audience On when already enabled restarted both real SAM meters in Combined Node1 with a USB presenter. N11 should compare this cost against the need to refresh routing after loss or reconnection.

### N10 workspace

[Workspace](../../macros/DWS_Workspace.js) owns selection, membership, the transition lock, timers, retry decisions, checkpoints and recovery. [Core](../../macros/DWS_Core.js) creates one instance, registers listeners and retains startup, settings sessions and call lifecycle. The [manifest](../../macros/manifest.json) now declares all 12 release sources. The Primary stores 13 macros including generated records. Each Node still stores two. A missing Workspace import stopped startup before any xAPI call.

The eight new [transition tests](../../installer-site/test/workspace-writes.test.js) passed before and after extraction. They exercised both directions for Combined Node1 in Two-Way and Combined Node1, Combined Node2 and Combined All in Three-Way. Run `node --test --test-name-pattern=N10 test/workspace-writes.test.js` from `installer-site`.

- Cancelled and expired confirmations could not authorize a later request. Each confirmed change issued one PATCH and one Apply per participating Node. Independent Nodes received no transition requests.
- After a Switch checkpoint and an unsuccessful Nodes save, the Primary restarted with target VLANs and expired challenges. It waited for Continue, renewed readiness and sent the first Apply without another PATCH.
- With applied receipts, a fresh Primary ran from each saved Nodes, Primary and finalizing record. It committed the target with the same tokens and cleared pending work without another PATCH or Node message. The full entry restored Room Controls after a completed restart.

On Node.js 24.24.0 all 13 syntax checks, 409 runtime checks, 116 installer checks, 550 full-suite tests, the hosted package check and production build passed. Local and simulated Webex deployments required 15 saves in Two-Way and 17 in Three-Way. The local installer, simulator and macro endpoint returned HTTP 200. The served revision, manifest and all sources matched the checkout.

The [RoomOS API guide](https://www.cisco.com/c/dam/en/us/td/docs/telepresence/endpoint/roomos-2602/api-reference-guide-roomos-2602.pdf#page=411) covers input configuration on pages 242–243, panels and messages on pages 411–417, graphics on page 433 and sharing and call status on pages 516 and 585–586. Simulations used Codec Pro and Codec Pro G2 fixtures, RoomOS 27.1.1 deployment data and IOS XE 17.15 switch fixtures. No registration, live Webex, RoomOS device, Catalyst or wiring was verified. Repeat cancellation, interrupted changes, peripheral return and final control visibility for each membership on [target hardware](#device-qualification). The root README and manual installation PDFs still predate the matched web installer inventory.

### N11 efficiency review

At `fa2bbfa`, the [N01 fixtures](#efficiency-measurements) ran against all 12 release sources. From `installer-site`, run `node --test --test-name-pattern='N01|N11' test/workspace-writes.test.js` to repeat the measurements and the four [audience On cases](../../installer-site/test/workspace-writes.test.js). Counts exclude startup for call setup and exclude call setup for repeated requests.

| Measurement | N01 | N11 | What a fresh read protects |
|---|---|---|---|
| Deployment saves and readbacks, Two-Way | 7 and 7 | 15 and 45 | Each extra Primary library adds one save. [Deployment](../../installer-site/src/deploy.js) checks each file immediately, across all codecs before activation and on its codec after restart. |
| Deployment saves and readbacks, Three-Way | 9 and 9 | 17 and 51 | The same three checks catch failed saves, staging drift and incorrect startup contents or flags. Node 2 adds two files. |
| Combine through commit, full Node status reads for Node 1 / both Nodes | 9 / 18 | 9 / 18 | [Workspace](../../macros/DWS_Workspace.js) checks activity before confirmation, PATCH, Apply and Primary configuration, twice around final routing checks, then after staging, reveal and commit. Reusing an earlier result can miss a call or sharing change. |
| Same Combine, Node inventory reads | 4 / 8 | 4 / 8 | Two consecutive observations establish stability. The next two catch losses during SAM setup and hidden control staging. The last check is read-only. |
| Missing Node 1 microphone, Primary inventory reads through ten minutes | 201 | 201 | The initial poll and 200 three-second polls keep checking for return. Slower polling delays both detection and the second observation needed to resume. |
| Combined Node1 call with USB presenter, panel saves and extension lists | 8 and 11 | 8 and 11 | [UI](../../macros/DWS_UI.js) verifies eight call-specific saves, two microphone reveals and hiding Room Controls. A cached list cannot verify a later change. |

**Repeated audience On.** In Combined Node1 with a USB presenter, the simulation delivered the current call's On action while [Audio Routing](../../macros/DWS_AudioRouting.js) still reported the audience enabled. Each request updated two panels and listed extensions three times to check each location and then the pair. Each [SAM](../../macros/DWS_Audio.js) rebuild read Ethernet streams and connected devices once each.

| Condition before the request | Local input reads | Connector changes | Meter stops / starts during request | Observed result |
|---|---|---|---|---|
| Healthy | 2 | None | 2 / 2 | Both working meters restarted with unchanged routing. |
| Ethernet input 5 removed from group 1 | 3 | One add | 2 / 2 | The request restored and verified the missing route. |
| Audience microphone disconnected | 2 | None | 2 / 0 | The USB presenter listener also stopped. Both zones resumed when the microphone returned on the same connector. |
| Reconnected, Ethernet meter start and three retries rejected | 2 | None | 2 / 2 | Audience samples could not select a camera before the request. Fresh samples selected input 2 afterward. |

Keep the current runtime. The healthy request restarts two working meters and republishes unchanged controls. Skipping the request based on the enabled flag prevents route repair. Even verified routing cannot distinguish a working meter from one that exhausted its retries. A selective restart would need to confirm meter health and microphone identity, preserve pending recovery and verify the visible controls. No device timing benefit was established.

On Node.js 24.24.0 all 13 syntax checks, 413 runtime checks, 116 installer checks, 554 full-suite tests, the hosted package check and production build passed. The local installer, simulator and macro endpoint returned HTTP 200. The served package and revision matched the checkout.

The [N10 simulation assumptions](#n10-workspace) apply. No registration, live Webex, RoomOS device, Catalyst or wiring was verified. On [target hardware](#device-qualification), measure command latency, check whether duplicate On actions occur and verify presenter tracking, audience camera selection and far-end audio during microphone loss and return. Loss of a meter listener alone does not establish audible loss. The [N09](#n09-audio-routing-and-camera) Split display and Composed view investigations remain open.

### N12 regression and instruction review

At `0772b06`, the bundled Node.js 24.24.0 runtime loaded the installed Rolldown binding successfully. All 13 macro syntax checks, 413 runtime checks, 116 installer checks, 554 full-suite tests, the hosted package check and production build passed. Vite warned about chunks over 500 kB. The [N10 simulation assumptions](#n10-workspace) apply. The [installer matrix](#installer-matrix) exercised both topologies through simulated Local and Webex transports with the checkout and a simulated pinned main revision. The suite covered staging interruptions, startup readiness, same-session retry, Post Deployment validation, workspace transitions and the N09 and N11 regressions.

The [localhost installer](http://localhost:5180/), simulator and macro endpoint returned HTTP 200. The served manifest and all 12 sources matched the checkout at revision `local-24caeb22ba13d5076803070d39d098d3e78addc76c3f82d67d54a86465d8e9ea`. This identifies the package offered for the lab run. For a physical run, compare the `VERSION` field in the Primary’s `DWS_Config` and each Node’s `DWS_State` with the served revision. Record only the revision from those files.

The [installation entry](README.md#installation-scope), [installer guide](../../installer-site/README.md#installer-workflow) and [Primary](../primary-codec-deployment.md) and [Node](../node-codec-deployment.md) plans now describe the matched package, workflow-specific access, inactive staging, ordered startup checks and same-session retry. Use the [current readiness messages](../../installer-site/src/deployment-evidence.js#L29) in place of the earlier markers in ADRs 0002 and 0003. For the in-call check, page 3 of the [End User Guide](../../EndUserGuide.pdf) calls the [Presenter Mics](../../macros/DWS_UI.js#L262) control Wireless Mics.

A separate simulation supplied successful startup events to the [validation code](../../installer-site/src/validation/installation.js) with the empty release catalog. Across both package origins, workflows and topologies, validation reads were blocked. Six checks remained outstanding in Two-Way and nine in Three-Way. The [installer](../../installer-site/src/validation/guide.js) requires passing checks to open Deployment Summary and export the PDF.

## Installer matrix

Cross Two-Way and Three-Way with Local Workflow and Webex-only Cloud Workflow. Exercise local source and pinned `main` independently of transport. Start each run with a fresh installation of the matched release. Use synthetic inventories to exercise upcoming extractions during development.

| Boundary | Evidence required |
|---|---|
| Load and plan | Reject missing or malformed manifests, incompatible installer contracts, mixed revisions, duplicate names, missing imports, cycles, unsupported roles and unsupported capabilities before writes. |
| Stage | Verify per-codec byte and active limits at the boundary and one unit above. Interrupt each save and readback. Confirm zero activations on incomplete staging. Retain unrelated macros. |
| Start | Check Node 1, optional Node 2, then Primary. Reject stale, out-of-order or wrong-source logs, missing controls, failed status publication and extra active Blueprint macros. Stop before the next codec on failure. |
| Retry | Simulate interruption after each activation, changed library content, wrong serial, pending state and session loss. Only a verified retry in the same session may restage its own interrupted installation. |
| Post Deployment | Remove, alter or activate each library in turn. Verify detection and a read-only resume. Check temporary helper cleanup after success, failure and cancellation. |

## Runtime regressions

- Exercise Split to Combined Node1 and back in Two-Way. In Three-Way repeat separately for Combined Node1, Combined Node2 and Combined All. Check that unselected Nodes remain independent.
- Interrupt before and after the Switch, Nodes and Primary checkpoints. Test expired challenges, partial VLANs, lost replies, Busy, late Peripheral Migration, missing devices and restart during finalization. Verify no blind replay of uncertain writes.
- Race call start, hangup, sharing, mute, settings changes, Presenter Track and source selection against recovery. Check that stale work cannot take over a newer call. Exercise SAM with real library code, microphone disconnect and reconnect, HDMI ownership and Presenter Reinforcement.
- Track the observed Split restart matrix resets during an active call, partial Composed selection after a source failure and repeated monitor rebuilds as separate behavior investigations. Reproduce them before deciding on fixes. Avoid silently preserving a defect as a required outcome.

### Efficiency measurements

Repeat the named N01 fixtures with the same simulated inputs. These counts establish a baseline for N11. Keep fresh authorization and safety checks intact. A lower command count alone does not establish faster device operation.

| Fixture and measurement interval | Observed commands |
|---|---|
| Four-source Deployment, Two-Way / Three-Way | 7 / 9 macro saves and 7 / 9 readbacks |
| Successful Combine through commit, Node 1 / both Nodes | 9 / 18 full Node status reads and 4 / 8 Node inventory reads |
| Two-Way Combine with missing Node 1 microphone, initial check through ten minutes | 201 Primary inventory reads while waiting for peripherals |
| Combined Node1 call setup with USB presenter, excluding startup | 8 panel saves and 11 extension lists |

## Device qualification

The [automatic checks](#automatic-deployment-validation) run for every supported design in both workflows. Record physical observations separately. At **Deployment complete**, record each Codec’s startup result and any switch warning before selecting **Continue**. If Deployment stops, record the phase, role, filename and redacted error before any same-session retry.

| Fresh installer run | Local Workflow | Webex-only Cloud Workflow |
|---|---|---|
| Two-Way | Untested | [Deployment complete, 2 of 2 verified](#two-way-cloud-deployment) |
| Three-Way | Untested | Untested |

Use the [hardware run record](../macro-hardware-qualification.md#run-record) for each installation. Record the exact package revision, workflow, topology, ordered codec models, RoomOS versions, registration, display configuration, switch model, IOS XE version and observed outcome for each physical run.

Cover Codec Pro, Codec Pro G2 and Codec EQ with the required AV Integrator option on the Primary EQ. Confirm release-specific Software Experience support before making claims. On the actual RoomOS Macro Editor, prove inactive library loading and startup after restart. Verify the Primary Room Navigator controls, Catalyst port readback, Peripheral Migration and Peripheral Restoration, local and far-end audio and video, Presenter Track and final Split Operation. Repeat interrupted deployment and recovery on hardware. Record unsupported or untested combinations explicitly.

Record the following observations separately from startup verification. Leave any case that could not be exercised untested.

- **N09 display.** During a Node call in Split, observe the displays across a Node macro runtime restart. Record any output change and recovery for the installed screen count.
- **N09 camera.** In Three-Way Combined Node1, check the far-end image and recovery if All Rooms Equal and the input 1 fallback both fail. A Composed status alone cannot establish which rooms were visible.
- **N11 audio and camera.** Record duplicate audience On requests and response times if observed. During Audience Microphone loss and return, check presenter tracking, audience camera selection and far-end audibility separately.

### Two-Way Cloud preflight

The fresh lab run used the localhost installer, Webex-only Cloud Workflow, Cisco Rooms Experience, Single Display and a C9200CX-8P. Switch Validation passed. Deployment stopped on the Primary with `Could not read startup logs on the codec.` Node 1 preflight, staging and startup were blocked. Neither Codec passed startup verification. The failure preceded the Cloud Deployment switch save and package writes.

On retry, Webex identified both the Primary and Node 1 as Cisco Room Kit EQ running RoomOS 27.1.1.5 (0895bfa9a80). The Primary reported AV Integrator enabled. Registration type and IOS XE build remain unconfirmed. The [served revision](#n12-regression-and-instruction-review) was available for Deployment. No installed revision or physical behavior was verified.

The Primary returned HTTP 200 for `Macros.Log.Get` at offset 0. The result held one `Offset` of 14 and 14 lines with IDs 1–14 and a `Macro` field. The [decoder](../../installer-site/src/deployment-evidence.js) expected individual offsets and missed the source field. Replaying the captured result reproduced the preflight failure. The corrected decoder recovered all 14 records, preserved their sources and returned 14 as the next offset. No capture or log contents are stored here.

[Webex tests](../../installer-site/test/webex-deployment.test.js) now exercise this format across both topologies. [Decoder checks](../../installer-site/test/workflow-evidence.test.js) reject inconsistent pages. Stale and wrong-source messages still cannot establish readiness. All 13 syntax checks, 413 runtime checks, 118 installer checks, 556 full-suite tests, the hosted package check and production build passed. Localhost served the updated installer and unchanged package.

### Two-Way Cloud staging

After the log decoder fix, both Codecs passed preflight. The installer saved and read back all 13 inactive Primary files. The settings check stopped on HTTP 429 for `Audio.ConnectorSetup`. A same-session Retry Deployment confirmed `Manual` and stopped on HTTP 429 for `Video.Input.Connector[1].Visibility`. With 750 ms browser latency, the next retry confirmed `Never` on input 1 and stopped on HTTP 429 for input 2 visibility. All three attempts stopped before Node 1 staging or Blueprint activation.

The localhost [relay](../../installer-site/server/webex-local.mjs) now forwards [Webex Retry-After](https://developer.webex.com/docs/rest-api-basics) on throttling. The [client](../../installer-site/src/webex/api.js) retries only the affected Device Configurations GET once. It waits the indicated seconds up to 90, defaults to 60 seconds without the header and stops on longer or invalid delays. A cancelled request cannot retry. The installer still requires the expected value from the selected Codec.

Offline replay confirmed `Manual` for audio and `Never` for input 1 after the simulated wait. A second simulated 429 on input 2 left its value unverified. [Webex tests](../../installer-site/test/webex-deployment.test.js) covered both topologies, cancellation, repeated throttling and no automatic replay of writes. All 13 syntax checks, 413 runtime checks, 120 installer checks, 558 full-suite tests, the hosted package check and production build passed.

### Two-Way Cloud Deployment

The operator repeated Deployment in the same installer tab with browser throttling. The [lab configuration](#two-way-cloud-preflight) used installer revision `895fa56` and the [matched local package](#n12-regression-and-instruction-review). Node 1 passed startup before the Primary. The installer verified both Primary log markers after restart, checked the installed package and displayed **Deployment complete** with **2 of 2 codecs verified** and no switch warning.

This run exercised recovery from interrupted Primary Staging. The [automatic read retry](#two-way-cloud-staging) was developed separately at `55b76bb`.

### Two-Way Deployment Validation

The operator confirmed a new installation at normal network speed after the installer update. The installer showed Deployment complete and the switch **Registered**. The Deployment Validation screen showed **Validation unavailable** and **0 of 2 codecs verified**. The screen does not establish whether Webex returned HTTP 429 or the installer retried a read. The operator confirmed the same [Two-Way Room Kit EQ lab](#two-way-cloud-preflight). The [Split sample](#two-way-webex-split-sample) subsequently confirmed the installed package revision. Registration type and IOS XE build remain unconfirmed.

At the time of this run, the release catalog contained no entries. The [installer](../../installer-site/src/validation/guide.js) skipped the Codec, Macros and Peripherals checks for both the Primary and Node 1. All six checks remain outstanding. Deployment Summary and PDF export were unavailable. The [current installer](#automatic-deployment-validation) no longer uses this catalog.

Room Navigator controls, physical port changes, peripheral movement, media, Presenter Track, final Split and the N09/N11 observations remain unverified.

### Read-only Webex qualification

The [localhost installer](http://localhost:5180/qualification.html) can sample the existing installation through Webex without another Deployment. The [lab procedure](../post-deployment/qualification.md#existing-installation-on-localhost) keeps generated records separate from immutable source comparisons. It cannot reconstruct startup or the original generated-file fingerprints.

The [lab tests](../../installer-site/test/qualification-lab.test.js) exercised Two-Way and Three-Way fixtures, changed source and revision, swapped Nodes, identity and organization mismatches, disallowed writes, cancellation, throttling, sign-in isolation and sanitized results. All 13 syntax checks, 413 runtime checks, 127 installer checks, 565 full-suite tests, the hosted package check and production build passed. The installer served the matched package and the qualification page. The lab endpoint rejected unauthenticated access.

### Two-Way Webex Split sample

On 2026-12-21 at 01:15:33 UTC for the Primary and 01:15:38 UTC for Node 1, the [read-only installer](#read-only-webex-qualification) at `2329ef6` sampled the existing Two-Way lab. Both Room Kit EQ devices reported Cisco Rooms and `ce27.1.1.5.0895bfa9a80`. Webex identities, Node assignment, platforms and activation flags matched. The Primary configuration and Node state both matched the [served revision](#n12-regression-and-instruction-review). All 11 Primary source fingerprints and the Node source fingerprint matched. Generated files were observed without a saved baseline. Startup was not resampled.

| Reading | Primary | Node 1 |
|---|---|---|
| Saved state | Split | Split, Single Screen |
| Live corroboration | Room Controls unresolved | Standby On |
| Active calls and presentation mode | 0, Off | 0, Off |
| Tracked peripherals and connected cameras | 3 and 2 | 2 and 1 |
| Macro runtime | Command advertised, response unresolved | Command advertised, response unresolved |

Primary AV Integrator was enabled. Presenter Track reported Available on connector 7 with no presenter detected. Camera control was unavailable. All five sampled Primary output delays were zero. Neither Codec yielded usable local preview, display or audio output readings. Counts alone cannot establish routing or peripheral migration.

The probe now requests [indexed Webex status fields](https://developer.webex.com/devices/docs/devices) for the four array branches and reports missing branches separately. It records recognized runtime fields or a restricted description of an unfamiliar response. A command acknowledgement cannot establish runtime health. Compare Combined Node1 and restored Split with the [repeat Split sample](#two-way-webex-split-baseline) and physical observations. The six skipped checks cannot be reconstructed from the lab sample.

The [updated lab tests](../../installer-site/test/qualification-lab.test.js) covered indexed requests, missing preview and camera fields, conflicting runtime readings and sanitized diagnostics. All 13 syntax checks, 129 installer checks, 413 runtime checks, 567 full-suite tests, the hosted package check and production build passed.

### Two-Way Webex Split baseline

On 2026-12-21 at 01:19:20 UTC for the Primary and 01:19:25 UTC for Node 1, the operator repeated the Webex sample with installer `d0a41a4`. Both identities, the role order, build, [package revision](#n12-regression-and-instruction-review), 12 source comparisons and activation flags matched the [first sample](#two-way-webex-split-sample). Both Codecs reported zero calls and presentation mode Off.

| Reading | Primary | Node 1 |
|---|---|---|
| Macros.Runtime.Status | Running via the Running field | Running via the Running field |
| Saved state and live corroboration | Split, Room Controls Split | Split, Standby On |
| Connected display outputs | 1 connected, 2 and 3 disconnected | 1 connected, 2 and 3 disconnected |
| Tracked peripherals and connected cameras | 3 and 2 | 2 and 1 |
| Audio local output IDs | 2, 4, 7, 8, 10, 905 | Branch missing |

Primary output 2 reported 10 connectors and 6 inputs. All five sampled output delays remained at 0 ms. Presenter Track reported Available on connector 7 with no presenter detected. Webex omitted its camera control setting and both local presentation instance branches. Verify preview, presenter camera control and Node audio on site. Missing values remain unknown. Compare peripheral identities and assignments separately from counts. The sample does not establish stopped-runtime behavior, media routing or release eligibility.

A [Webex replay](../../installer-site/test/webex-deployment.test.js) showed that guided validation returned unknown for the `Running` field recognized by the lab probe. Both paths now use the [same decoder](../../installer-site/src/device.js). Synthetic boolean and string values covered running and stopped responses. Acknowledgements and ambiguous results stay unknown. All 13 syntax checks, 130 installer checks, 413 runtime checks, 568 full-suite tests, the hosted package check and production build passed.

### Two-Way Webex Combined Node1

On 2026-12-21 at 01:24:08 UTC for the Primary and 01:24:12 UTC for Node 1, the [read-only installer](#read-only-webex-qualification) reported the [expected Two-Way states](../post-deployment/validation-matrix.md#transitions). The Primary saved Combined Node1 and showed Combined Room Controls. Node 1 saved Combined and reported Standby Off. Both runtimes remained Running. Identities, activation flags, all 12 sources, installed revision, camera counts, connected displays and Primary delays matched the [Split baseline](#two-way-webex-split-baseline). Neither Codec had an active call. Both reported presentation mode Off.

| Observation | Split | Combined Node1 |
|---|---|---|
| Tracked peripherals on Primary and Node 1 | 3 and 2 | 5 and 0 |
| Connected cameras on Primary and Node 1 | 2 and 1 | 2 and 1 |
| Primary output 2 connectors | 10 | 9 |
| Primary output 905 connectors | Count unavailable | 1 |

The counts are consistent with two peripherals moving to the Primary and the [HDMI 1 routing change](../../macros/DWS_AudioRouting.js#L343). They cannot identify individual devices or the routed connector. The sample does not confirm physical port changes, Navigator operation, audibility or the displayed picture.

### Automatic Deployment Validation

Both workflows run the [automated checks](../../installer-site/src/validation/installation.js) for every supported Two-Way and Three-Way design without release qualification. The matched package, device support, user-selected roles and startup requirements still apply. Each installation supplies its own baseline for the Codec model and build, installed files, Node standby settings, cameras and other peripherals.

Cloud uses Webex exclusively and rechecks the signed-in organization and target identities. Local retains the Codec session credentials for validation. An active presentation or preview blocks preflight. If presentation mode is Off and the local presentation instance branch is absent, preview remains unconfirmed and requires an on-site check. Runtime status is read after activation. Check Again repeats the reads without repeating Deployment.

Deployment Summary and PDF export require all seven Two-Way or ten Three-Way results to pass, including switch registration. A missed reading, blocked check or switch warning cannot establish success. The existing lab can still be sampled separately. Its earlier installation has no retained generated-file baseline for automatic validation.

The [regular installer tests](../../installer-site/test/installer-validation.test.js) exercised both workflows and topologies with synthetic hardware, including retry after a stopped runtime, a missing microphone and a switch registration warning. All 13 syntax checks, 134 installer checks, 413 runtime checks, 572 full-suite tests, the hosted package check and production build passed.

In the [installer simulator](../../installer-site/simulator/), Two-Way Cloud verified both Codecs and switch registration. Deployment Summary opened with Export PDF available. Three-Way Local verified all three Codecs and switch registration. Stopping the simulated Node 1 runtime failed only its Macros check. Check Again reproduced the failure and kept Deployment Summary disabled. Restoring the healthy condition verified all three Codecs and enabled Deployment Summary again. These runs contacted no hardware. A fresh hardware run of this installer change remains untested.
