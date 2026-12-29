# Post Deployment test plan

Use this plan to test the Divisible Workspace Blueprint [implementation](implementation.md). The hardware matrix describes physical coverage. [N12](../native-libraries/verification.md#automatic-deployment-validation) runs automated checks independently of that coverage. A passing installer test suite alone establishes no physical room result.

## Baseline and test setup

Run `node --test` in [installer-site](../../installer-site). Extend the existing deployment, evidence, Webex, simulator and plan suites. Exercise the web UI via [localhost](http://localhost:5180/) and the development simulator. Test the Pages build locally without publishing. Use only synthetic identities, aliases, measurement records and secrets in fixtures. No customer accounts, recordings or actual meeting details in test artifacts.

Use identical expected outcomes for both adapters. Cloud tests must fail on a direct Codec request, including after timeout or reauthentication. Local tests must fail on a Webex fallback. Separate tests that exercise a transport fixture from tests run on actual hardware. Mark all simulator views and exports as simulated. Isolate simulator storage from real sessions.

## Automated and simulator acceptance

Run the [matrix](validation-matrix.md) against scripted observations and a controllable clock. Each row specifies a regression or failure case and the observable result it must produce. Keep a healthy reference run beside each failure test.

| Case | Exercise | Required result |
| --- | --- | --- |
| AT01 | Resolve main, change the branch mid-download, fail one fetch, substitute incompatible runtime or remove a required permission | The valid run uses one revision. Missing or incompatible prerequisites stop before Deployment writes. A post-activation-only signal is deferred. |
| AT02 | Replay the same identities, states and observations through Local and mocked Webex. Inject authorization loss, throttling, timeout, malformed data and missing branches | Same check results for equivalent evidence. Errors keep distinct causes. No cross-transport fallback, unbounded poll, duplicate operation or secret in logs. |
| AT03 | Expand every design branch. Feed wrong serial, wrong role, duplicated ID, saved Combined with live Split, unknown status, and a missing check | No false pass. Correctly exclude design-inapplicable checks. Prove A cannot be overridden, C needs explicit substitution, T needs observation, and W permits completion. |
| AT04 | Choose each scheduler attachment, several possible Controllers, missing microphone IDs, speakers and optional confidence output. Generate different Node 1 and Node 2 records through the web installer | Reject ambiguity. Only intended schedulers migrate. Node-specific identities, display encoding and experience survive save/readback. |
| AT05 | Simulate successful Two-Way and Three-Way through both workflows. Inject Primary and Node staging/startup failures, stale logs and registration warning | Preserve existing preflight and activation order. Failed Deployment reruns only under its original safeguards. Post Deployment begins only on verified startup and retains evidence. All required scenarios and returns are distinct. |
| AT06 | Start without Presenter Track, configure late, change connector, lose and restore detection, repeat setup, perform failed and successful walk tests | No restart or duplicate listeners. Stale events cannot select the old camera. Failed walk or missing setup blocks relevant results. Optional Node guidance remains optional. |
| AT07 | Simulate migration in different orders with one missing microphone, wrong Controller role, late scheduler, stale disconnect, duplicate ID and wrong Node with matching count | Show each affected device. Require verified membership and pairing in both directions. Unselected room and Primary originals remain unchanged. |
| AT08 | Delay transitions across 180 and 300 seconds, reject switch or Node requests, drop acknowledgment, send a superseded response, leave a Node Combined on Split | Warn, stop monitoring and identify failures. No timer-only pass or automatic transition. Primary-led recovery and fresh Check Again reads resolve only current evidence. No indefinite runtime retries. |
| AT09 | Place a simulated call, generate remote administration activity, interrupt sharing or disconnect the participant. Repeat with both automation defaults | No automatic dialing or hangup. Require remote confirmation. Retain valid checks, recheck active state and default on replacement call. A call ending alone never completes validation. |
| AT10 | Exercise all microphone options, room speech, reinforcement, output delay and microphone control combinations including None | One coverage result per workspace with separate video evidence. No per-mic speaking loop. No installer calibration writes. Verify every Split restoration and expected conditional omissions. |
| AT11 | Run fixed and manual views with each Node subset, speaker changes, fallback paths and consecutive calls | Excluded input never requested. Both fixed views hold during speech. UI follows active mode. Re-enabling works and the next call honors the configured default. |
| AT12 | Exercise Single and Dual Display with optional confidence output, local and remote sharing, Node source interruption and Split | Correct expected screens and controls per experience. No additional method selector. Verify restoration after each Split. |
| AT13 | Expire Webex access or interrupt a local session mid-transition. Save and Exit, close tab, refresh, resume while combined, change device or revision, try stale tab or unavailable storage | No redeploy. Require authentication and fresh scope. Retain valid evidence only. Explain changed scope or unsaved progress. Validate seven-day expiry, sign-out retention and deletion on confirmed Start over. |
| AT14 | Fail a display check while audio passes, then fix and retest. Export both outcomes with long notes, different optional fields and privacy options | Independent work remains accessible. Only current results appear. Repaired failures disappear. Unresolved issues and last state appear in incomplete export. No excluded identifiers, credentials or raw data. Verify all pages visually. |
| AT15 | Block popup, fail PDF generation, retry export, explicitly decline, confirm Finish and revisit Home | Failure preserves recovery. Incomplete cannot Finish. Successful Finish clears access and the matching record only. Resources, guide links, wiring reference and support notices remain usable. |
| AT16 | Run simulator controls end to end without networked device access, then repeat a real workflow with a different installation | Controls simulate state, inventories, pairing, tracking, calls, sharing, disconnection, expiry and report failure. Simulation results cannot verify or overwrite a real installation. |

### Simulator work

Extend [scenario.js](../../installer-site/simulator/scenario.js), [transport](../../installer-site/simulator/codec-transport.js), [fixture state](../../installer-site/test/fixtures/simulated-codec.js) and [simulator UI](../../installer-site/simulator/main.js). The current simulator starts the Local path with fixture macros. Add a mocked Webex adapter and align the Resources callback with the real workflow. Change the saved state, widget, standby, connected inventory and pairing independently to make contradictions reproducible. Use deliberately distinct Node identities.

Provide selectable presets for successful Two-Way and Three-Way, unconfigured Presenter Track, missing Node microphone, incorrect Navigator pairing, stuck Split, unreachable Codec, expired Webex authorization, dropped call, refresh and recovery, export failure and unresolved required check. Include both experiences where eligible. Manual controls should allow temporary readings to change without resetting the run.

## Hardware acceptance

Record one row per actual run. Use the exact installer version, deployed commit, Codec family and RoomOS build per role, registration, experience, switch model and IOS XE, room count, displays, microphone types, scheduler wiring and test outcome. Record unavailable capabilities explicitly. All entries below await hardware.

| Run | Experience | Workflow | Topology | Mandatory sequence |
| --- | --- | --- | --- | --- |
| HW01 | Cisco Rooms | Cloud | Two-Way | N1, S1 |
| HW02 | Cisco Rooms | Local | Two-Way | N1, S1 |
| HW03 | Cisco Rooms | Cloud | Three-Way | N1, S1, N2, S2, ALL, SALL |
| HW04 | Cisco Rooms | Local | Three-Way | N1, S1, N2, S2, ALL, SALL |
| HW05 | Microsoft Teams Rooms | Cloud | Two-Way | N1, S1 |
| HW06 | Microsoft Teams Rooms | Local | Two-Way | N1, S1 |
| HW07 | Microsoft Teams Rooms | Cloud | Three-Way | N1, S1, N2, S2, ALL, SALL |
| HW08 | Microsoft Teams Rooms | Local | Three-Way | N1, S1, N2, S2, ALL, SALL |

1. Cloud uses cloud-registered devices through Webex alone. Local uses the management network and direct sessions. Keep earlier switch validation unchanged.
2. Run the full [technician sequence](../post-deployment-validation.md#guided-validation) for every eligible row. Exercise both PDF outcomes and resume mid-run. Use an actual remote participant for the all-rooms call. Verify physical media, pairing and final independent operation, then repeat the cycle to expose stale state.
3. Across the runs cover supported Codec Pro, Pro G2 and EQ combinations, Primary EQ with AV Integrator, compatible switch sizes, single and dual displays, confidence outputs, both automation defaults, Room Vision PTZ and PTZ 4K where supported, Cisco Pro Series Table and Ceiling microphones, dedicated Cisco, USB, analog and no presenter source, applicable reinforcement and speaker designs. Include absent, migrating, retained and standalone schedulers. Record any uncovered variant.
4. In the development lab only, add partial Three-Way calls with each Node alone. Test both fixed modes, manual selection, composition fallback and no audio, video or content from the unselected room. Place successive calls after overrides. Test late Presenter Track setup and reassignment. These extra calls do not extend the installation checklist.
5. Interrupt a transition, simulate loss of a peripheral and an authenticated session, recover a failed Split, and check a dropped call on real hardware. Verify no unrelated device writes. Verify distinct Node identities through both web installer workflows. Do not change existing installations for an acceptance run.

## Release evidence

For each workflow and eligible device combination, record the observed API, permission, return shape and negative case for every required automated reading, including state, activation, runtime running, calls, identity, and peripheral presence and departure. Verify any new diagnostic and confirm that unavailable confirmable signals have a documented physical alternative. Compare installer results against actual Codec state and observed room behavior.

Release only the combinations supported by the selected release and passing applicable automated, simulator and hardware cases. Retain sanitized results, coverage gaps and defects with the revision under test. An unresolved mandatory failure, leaked secret, cross-workflow connection, unselected-room media exposure or unverified final restoration blocks acceptance. Update the installer README and relevant guides before release. Publication and pushes remain separate user decisions.
