# Divisible Workspace Blueprint macro remediation plan

**The original plan is complete as of Phase 158 (`5e84d6d`).** Ten of the 11 priorities were implemented and tested in simulation. Automatic Microphone Ducking was retired in favor of Presenter Reinforcement.

**Phase 151 supersedes Phases 147 and 149.** [Phase 15 hardware qualification](macro-hardware-qualification.md) remains pending. All 457 installer tests passed, including 327 workspace tests, 11 SAM tests and 15 Webex Catalyst tests. These results use simulated codecs and switch responses. They do not establish what a remote participant can hear or see.

This is the working plan for the [original macro review](macro-code-review.md), the second review at `36c7b57`, the third review at `d1f44e5`, the fourth review at `3665000`, the fifth review at `1bf5e29`, the sixth review at `8278562`, the seventh review at `787c599`, the eighth review at `720fc30`, the ninth review at `007e6d7`, the tenth review at `ecb4275`, the eleventh review at `bab81e2`, the twelfth review at `6516930`, the thirteenth review at `2fd0fed`, the fourteenth review at `c88be1a`, the fifteenth review at `680672e`, the sixteenth review at `2dd39ea`, the seventeenth review at `bbe41be`, the eighteenth review at `93c37da`, the nineteenth review at `1a3d8a9`, the twentieth review at `e5d1aae` and the twenty-first review at `34cb406`. The [post-deployment delivery plan](post-deployment/delivery.md) has its own phase numbering.

## Progress against the original plan

The [original review](macro-code-review.md#5-recommended-remediation-order) listed 11 priorities. The first saved plan at `d549e65` already included Phases 1 through 5. **Four priorities had code and simulated coverage then. Ten do now. Automatic Microphone Ducking was retired by decision. No original software priority remains partial.** The [detailed status](#first-review-priorities) also tracks Advanced Settings, installer validation and image integrity separately. Those entries do not increase the original count.

| Priority | Implemented at first plan | Implemented through Phase 158 | Assessment |
|---|---|---|---|
| P0 | 3 of 4 | 4 of 4 | Switch readback and retry, Combine and Split receipts, and selection and idle checks were already covered. Both camera control paths now restrict fixed views to participating rooms. |
| P1 | 1 of 4 | 3 of 4 | Verified peripheral return and serialized SAM operations with per-call resets are covered. Nodes restore their saved settings, wait for idle during recovery and reject obsolete standby and tracking commands. Automatic Microphone Ducking was retired in favor of Presenter Reinforcement. The README still describes ducking. |
| P2 | 0 of 2 | 2 of 2 | Widgets and buttons share camera and audio operations. Configuration, XML and PIN checks are in place. Unreadable uptime uses the reboot delay. Unverified Remote Access status blocks call automation. |
| P3 | 0 of 1 | 1 of 1 | Core separates panel rendering, persistence, camera selection and audio profiles within the existing deployment files. Profiles distinguish room membership from microphone availability. These functions still share module state. |

The installer suite grew from 196 to 457 passing tests. Workspace tests grew from 84 to 327, including 18 added since `4b2c70a`. All physical checks remain pending.

## Original plan follow-up

The review at `4b2c70a` left two partial priorities. The [workspace tests](../installer-site/test/workspace-writes.test.js) now reproduce the startup and standby cases through the Primary entry point and the real message handlers. See the [physical checks](macro-hardware-qualification.md#original-plan-follow-up-qualification) and the [ninth cycle](#ninth-remediation-cycle) for the codec, RoomOS, registration, switch, fixed stream and release assumptions across Two-Way and Three-Way installations.

| Phase | Behavior and regression evidence | Local commit |
|---|---|---|
| 136 | Start the Primary once after 60 seconds if uptime is missing, invalid or below 100 seconds. A failed alert cannot prevent startup. | `e1628e8` |
| 137 | Reject explicit Remote Access errors and invalid sessions. Retain bounded reads and suppress automation while status is uncertain. | `560a821` |
| 138 | Prevent WebView notifications from bypassing idle recovery on a restarting Node. | `3ec0173` |
| 139 | Require a single status document with unambiguous fields and a unique transition receipt before switching. | `7f2f807` |
| 140 | Verify exact peripheral and Touch Panel profile paths before accepting migration evidence. | `615c448` |
| 141 | Scope standby and tracking commands to a Node session. Retire earlier commands after Split, another Combine or a Node restart. | `1915e13` |
| 142 | Order standby events per session. Reject duplicates, reversed delivery and stale session lookups across participating Nodes. | `81fb90d` |
| 143 | Finish issued standby work before Split. Discard superseded queued commands and allow work after a rejection. | `c8821ef` |
| 144 | Preserve pending EndCall cleanup when Split interrupts a session read. Resume on cancellation only if no new call intervened. | `8bc208c` |
| 145 | Match the hidden session to the Combine challenge before changing VLANs. Retry publication without replaying configuration. | `7bb93b4` |
| 146 | Retry missing standby session reads up to three attempts. Never repeat an ambiguous standby POST. | `5c84a68` |
| 147 | Superseded by Phase 151. The Primary previously read the last standby sequence from the Node. | `50a3b56` |
| 148 | Record outstanding device checks for these paths. | `d3223bc` |
| 149 | Superseded by Phase 151. The Node previously published its sequence before each standby command. | `667d067` |
| 150 | Reconcile the original priority table with the local implementations and simulation results. | `61e85c0` |
| 151 | Assume codec time advances normally. Order standby events at the Primary and keep the Node session ID unchanged during standby. Verify wake after a Primary restart and rejection of an earlier Standby. | `687b048` |
| 152 | Recheck the 11 original priorities and update the restart qualification check. | `0fb3081` |
| 153 | Release an unconfirmed Combine or Split immediately if the confirmation prompt fails. Ignore responses to the failed request. | `371da91` |
| 154 | Keep recovery locked when Check Again or Continue fails to display. Report the failure and accept only a fresh prompt. Verify that recovery issues no duplicate PATCH or Apply. | `865e5b6` |
| 155 | Keep progress messages on the room display independent of the Controller prompt. Continue verification when a progress message cannot be displayed or cleared. | `2283f0d` |
| 156 | Preserve selection, availability and persistence checks when an alert fails. Log the failed alert without raw device errors. | `a045e73` |
| 157 | Verify independent and global SAM thresholds, sample rates and voice gating. Verify that a synchronous callback error is logged without its contents and the next sample is delivered. | `8b4a9ed` |
| 158 | Record the regression results and the remaining Controller and room display checks. | This record |

**Control messages.** The Primary and Nodes run one release. The Primary reads the participating Node's hidden `dws_control_session` widget before sending a standby or tracking command. Tracking retries retain the original session and sequence. The separate `dws_transition_status` widget still carries transition receipts. No additional configuration file or per-event macro save is required.

**Verification limits.** The session read adds an authenticated request per participating Node. An unavailable session suppresses delivery. Verify standby, wake and delayed message handling on the installed codecs.

## Twenty-first remediation cycle

Use the [qualification record](macro-hardware-qualification.md#twenty-first-review-qualification) and the [ninth cycle](#ninth-remediation-cycle) codec, RoomOS, registration, switch, fixed stream and release assumptions. The Primary owns both microphone controls.

| Phase | Behavior and regression evidence | Local commit |
|---|---|---|
| 126 | Share a one-shot panel command delay across the microphone tests. | `1428420` |
| 127 | Hold the selected group's visibility read after the simulated panel moves. Confirm the other group completes independently. | `cc767b4` |
| 128 | Hide and verify the outdated action before retrying a microphone reveal. Exercise both groups with a tap in progress when visibility checks fail. | `153239b` |
| 129 | Preserve a completed tap when an earlier visibility check finishes late. Verify both locations against current routing before repairing them. Cover the first and final attempts and hangup followed by another call. | `3469035` |
| 130 | Record the regression results, physical checks and comparison with the original plan. | `c2a89e0` |
| 131 | Simulate a hide command that succeeds without moving the panel. Confirm the next reveal waits until the stale action is hidden. Removing the hide in memory fails this test. | `d6e5e64` |
| 132 | Track each group's verified updates. Preserve the buttons after a rapid mute and unmute even if the final setup read fails. | `1fe644d` |
| 133 | Read panel inventory outside the audio queue before attempting a repair. Both groups can respond while that read is pending. Discard an obsolete repair after another tap. | `81af88b` |
| 134 | Share the call, routing and revision checks between reveal and repair. Reuse simulated delayed reads, rejected updates and inventory failures. | `c703906` |
| 135 | Record the final review, passing tests and additional device checks. | This record |

## Twentieth remediation cycle

Use the [qualification record](macro-hardware-qualification.md#twentieth-review-qualification) and the [ninth cycle](#ninth-remediation-cycle) codec, RoomOS, registration, switch, fixed stream and release assumptions. The changes concern the Primary's RoomOS controls. Microphone routing stays serialized.

| Phase | Behavior and regression evidence | Local commit |
|---|---|---|
| 120 | Distinguish panel update and inventory readback failures in diagnostics. Include the scoped panel ID, xAPI path and requested location. Exclude raw device responses. | `0bca8fe` |
| 121 | Render microphone panels hidden by default. Use the requested location when repairing a verified button. | `d1f24d9` |
| 122 | Use the same group, input and panel mapping for simulated taps and restart assertions. | `79df912` |
| 123 | Let either microphone group respond and later panels install while the other group's reveal is delayed. Reconcile routing changes made during a reveal. | `c5f37e0` |
| 124 | Block synthetic taps and monitoring updates on staged microphone buttons before reveal starts. Accept the first visible tap during readback. | `3009c85` |
| 125 | Record regression evidence and remaining hardware checks. | This record |

## Nineteenth remediation cycle

Use the [qualification record](macro-hardware-qualification.md#nineteenth-review-qualification) and the [ninth cycle](#ninth-remediation-cycle) codec, RoomOS, registration, switch, fixed stream and release assumptions. The Primary owns microphone controls. The Node checks its own Navigators independently of the Primary's read-only Check Again action.

| Phase | Behavior and regression evidence | Local commit |
|---|---|---|
| 114 | Track unfinished microphone controls across setup retries. Handle each pair independently so a failed update cannot skip the other pair or later controls. | `824acca` |
| 115 | Install both RoomOS buttons for each microphone group hidden. Verify both before revealing the action for the observed routing. Ignore unverified events and accept the first visible tap. Retry failed reveals without reinstalling verified panels. After three attempts retire the affected controls until the next call. | `06440e8` |
| 116 | Share the busy state for fallback verification and tracking. Keep input 1 as the successful fallback and leave outgoing video mute under user control. | `5db02a9` |
| 117 | Record source commands through a shared test helper while preserving the observation window of each scenario. | `e811a1f` |
| 118 | Document and test the temporary three-second checks after a late Navigator event, the return to 30-second checks and cancellation once both roles are verified. | `592d84b` |
| 119 | Record regression evidence and remaining hardware checks. | This record |

## Eighteenth remediation cycle

Use the [qualification record](macro-hardware-qualification.md#eighteenth-review-qualification) and the [ninth cycle](#ninth-remediation-cycle) codec, RoomOS, registration, switch, fixed stream and release assumptions. Split still pauses on the Primary after three minutes. Local Node monitoring remains independent of Check Again.

| Phase | Behavior and regression evidence | Local commit |
|---|---|---|
| 108 | Poll the Node inventory every 30 seconds after the initial three-minute window until the configured Navigators are verified. A matching Navigator event triggers an immediate check and extends three-second polling through 45 seconds after the event. Retire the timer on success or a new Apply. Test a late Controller with no event, Minimum1 and read-only Check Again before Continue. | `e07ebdb` |
| 109 | Reconcile the audience and presenter buttons with observed routing after installation. Test muting while the other button loads and turning the microphone back on. | `59cb667` |
| 110 | Use the same fixed view command and verification for overlapping source reports. Verify a second report during acknowledgement produces no extra command. | `5269bc1` |
| 111 | Preserve the newer verified source during tracking. Check that an older read cannot leave the live view and the selected mode out of sync. | `7931ad3` |
| 112 | Assume input 1 succeeds. Remove the Phase 105 retry budget and ignore ambiguous feedback during the switch. Keep video mute under user control. | `a6efb8b` |
| 113 | Record regression evidence and pending physical qualification. | This record |

## Seventeenth remediation cycle

Use the [qualification record](macro-hardware-qualification.md#seventeenth-review-qualification) and the [ninth cycle](#ninth-remediation-cycle) codec, RoomOS, registration, switch, fixed stream and release assumptions. Treat Primary input 1 as an available, successful fallback. Keep video mute under user control. Further qualification focuses on normal operation and the view seen at the far end.

| Phase | Behavior and regression evidence | Local commit |
|---|---|---|
| 103 | Keep one fixed view command in flight when scalar notifications overlap its acknowledgement or readback. Discard a superseded read and require OK and a fresh Composed status. | `9d3a813` |
| 104 | Retain the notification's original camera generation across delayed reads and fallback inspections. Preserve a newer verified choice while correcting live independent inputs. | `36c21f1` |
| 105 | Bound repeated input 1 writes from malformed feedback during the same recovery. | `9e6a4ad` |
| 106 | Share the delayed command and read simulator and give each interruption an explicit action and expected result. | `c09d52c` |
| 107 | Record simulated results and remaining device checks. | This record |

## Sixteenth remediation cycle

Use the [qualification record](macro-hardware-qualification.md#sixteenth-review-qualification) for Two-Way and Three-Way installations under the [ninth cycle](#ninth-remediation-cycle) codec, RoomOS, registration, switch, fixed stream and release assumptions. The Primary uses input 1 for fallback and leaves outgoing video mute under user control.

| Phase | Behavior and regression evidence | Local commit |
|---|---|---|
| 98 | Check live status before replacing pending Manual recovery. Discard observations from an older recovery and recheck the current source. Transfer an outstanding inspection to a workspace request after hangup. | `645131e` |
| 99 | Share delayed recovery setup, specify the expected result of each warning scenario and document asynchronous warning delivery. | `a9a7762` |
| 100 | When a malformed notification in a partial Three-Way call leaves a verified fixed view reporting only Composed, reapply the exact authorized connector list once. Fall back to verified input 1 and Manual on failure, presenter invalidation or another malformed notification during verification. Honor a newer choice or hangup. | `384451a` |
| 101 | Retain the fixed view only after a successful acknowledgement and a fresh Composed read. Treat an empty response or missing OK status as unconfirmed. | `fe4feb1` |
| 102 | Record regression results and pending physical checks. | This record |

## Fifteenth remediation cycle

Use the [qualification record](macro-hardware-qualification.md#fifteenth-review-qualification) for Two-Way and Three-Way installations under the [ninth cycle](#ninth-remediation-cycle) codec, RoomOS, registration, switch, fixed stream and release assumptions. The Primary falls back to input 1 and leaves outgoing video mute under user control.

| Phase | Behavior and regression evidence | Local commit |
|---|---|---|
| 93 | Recheck the live source on malformed notifications. Correct independent inputs without treating a malformed event as confirmation of input 1. Transfer unfinished isolation checks to a new workspace request. | `91cb29e` |
| 94 | Release Manual recovery before issuing the final warning. A delayed warning must not repeat tracking, Node delivery or the warning itself. Correct genuine drift and ignore stale notifications when the live source is safe. | `170a2a3` |
| 95 | Keep one ownership check through the command, verification, tracking and controls. Allow a later input 1 event to retry an unconfirmed read. | `94fe875` |
| 96 | Specify expected retry outcomes and separate the delayed operation from its response. Cover malformed events during pending recovery. | `34079d8` |
| 97 | Record the simulation results and pending physical checks. | This record |

## Fourteenth remediation cycle

Use the [qualification record](macro-hardware-qualification.md#fourteenth-review-qualification) for Two-Way and Three-Way installations under the [ninth cycle](#ninth-remediation-cycle) codec, RoomOS, registration, switch, fixed stream and release assumptions. The Primary never changes outgoing video mute.

| Phase | Behavior and regression evidence | Local commits |
|---|---|---|
| 89 | Require scalar connector IDs for presenter discovery, workspace isolation and input 1 verification. Reject arrays even when they contain one valid ID. | `c6f0a66`, `e768582` |
| 90 | Retain Manual recovery through command, readback and tracking delays. A newer independent input event takes over the correction and retires unfinished tracking. Verify input 1 and warn once on successful fallback. | `d2cfe56`, `ece22bd` |
| 91 | Name the shared response check for reads and writes. Dispatch ordinary test actions through the configured layout and share the delayed rollback fixture. | `0a73123`, `16d0591`, `18962bf`, `e58810b` |
| 92 | Distinguish three panel readbacks per successful save from three installation attempts. Test malformed discovery during a superseding read. | `c066731`, `a65a971` and this record |

## Thirteenth remediation cycle

Use the [qualification record](macro-hardware-qualification.md#thirteenth-review-qualification) for Two-Way and Three-Way installations under the [ninth cycle](#ninth-remediation-cycle) codec, RoomOS, registration, switch, fixed stream and release assumptions. The Primary uses input 1 for fallback. Only the user controls outgoing video mute.

| Phase | Behavior and regression evidence | Local commits |
|---|---|---|
| 84 | Accept events only from controls belonging to the current call layout after their panel installation is verified. Discard early clicks, including those received during the first readback. | `cc045ee`, `96a81a7` |
| 85.1 | Compare overlapping stable presenter notifications with the connector of the verified Rooms and Presenter view. | `e9ecd33` |
| 85.2 | Bind corrections and rollback to the selected presenter. An older correction cannot adopt a connector moved after a fresh selection. | `0250bb0` |
| 86 | Superseded setup discovery requires a verified replacement or a retry. Reject malformed observations. Keep the three-attempt limit and accept verified absence. | `51ae830`, `567cddc` |
| 87 | When a fixed view cannot be restored, verify input 1 and Manual tracking and warn. Leave tracking unconfirmed on failure. Never apply stale rollback after hangup or a newer choice. | `3f4c629`, `7768cc9` |
| 88 | Share xAPI response validation, retain deferred selection data, distinguish rediscovery from repeated notifications and test the installed controls and delayed corrections. | `ef00f8d`, `741f55e`, `9b06170`, `03e5426`, `2d5acaf` and this record |

## Twelfth remediation cycle

Use the [qualification record](macro-hardware-qualification.md#twelfth-review-qualification) for Two-Way and Three-Way installations. The [ninth cycle](#ninth-remediation-cycle) codec, RoomOS, registration, switch, fixed stream and release assumptions still apply. The Primary falls back to input 1 and leaves video mute under user control.

| Phase | Behavior and regression evidence | Local commits |
|---|---|---|
| 79 | Exclude unverified controls from updates and event handling. Attempt to remove only the unverified panels after the third failure. Retry installation on the next call. | `c3d8362`, `188e223` |
| 80.1 | Keep the presenter discovery revision with a deferred choice. Fall back to Manual on input 1 if discovery changed before the Primary applies that choice. | `9b36a76` |
| 80.2 | Recheck source isolation when a newer selection supersedes a pending read. Keep the new selection independent of the old discovery revision. | `30fe3a1` |
| 80.3 | Fall back to Manual on input 1 if the presenter disappears or moves while Rooms and Presenter is active. Preserve a stable view on a repeated notification of the same verified connector. | `c08a9a6` |
| 80.4 | Share source and tracking checks during selection and rollback. Reject a restored composition if discovery changes during rollback. | `bc64789` |
| 81.1 | Retry rejected presenter discovery reads during setup. Accept verified absence immediately. After three failures warn and continue without a verified presenter. | `a9a479e` |
| 81.2 | If Primary tracking fails three times during setup, warn once and keep the selected mode. Voice switching remains active in Automation. Node delivery retries remain silent. | `8117c90` |
| 82 | Share the interrupted panel fixture and distinguish a same-connector notification from rediscovery in correction tests. | `0639369`, `9c1b041` |
| 83 | Clarify setup retries and record regression and qualification coverage. | This record |

## Eleventh remediation cycle

Use the [qualification record](macro-hardware-qualification.md#eleventh-review-qualification) for Two-Way and Three-Way installations. The [ninth cycle](#ninth-remediation-cycle) platform, registration, switch, fixed stream and release assumptions still apply. The Primary uses input 1 for fallback and leaves outgoing video mute to the user.

| Phase | Behavior and regression evidence | Local commits |
|---|---|---|
| 74.1 | Allow three attempts for each setup action that reports failure to the setup loop, including across camera pauses. Microphone routing and monitoring handle their own observation and recovery. | `8c03af9` |
| 74.2 | Warn after three failed attempts to load controls, continue camera automation and wait until the next call to retry missing controls. | `5e3f24c` |
| 74.3 | Preserve successfully installed controls and attempt later panels even if an earlier panel fails. | `5e8b52e` |
| 75 | Invalidate a pending Rooms and Presenter correction, selection or rollback when presenter discovery changes, even if the same connector returns. | `1498ccb`, `c4f8a4b` |
| 76 | Keep the latest camera choice from the owning call during paused setup. Apply it only after verification and discard it on hangup. | `7eea7a1` |
| 77 | Document the conditional Primary activity check and share the delayed camera status and final save interruption fixtures. | `809c052`, `9511049`, `fde0504` |
| 78 | Verify that a failed panel installation and an independent banner retry preserve the deferred selection in both topologies. | `bec4544` and this record |

## Tenth remediation cycle

Use the [qualification record](macro-hardware-qualification.md#tenth-review-qualification) for Two-Way and Three-Way installations. The [ninth cycle](#ninth-remediation-cycle) platform, registration, switch and release assumptions still apply. The Primary falls back to input 1 and leaves video mute under user control.

| Phase | Behavior and regression evidence | Local commits |
|---|---|---|
| 68 | Request input 1 when an independent camera event arrives and status is unavailable. Reject Rooms and Presenter correction if the presenter disappears before or during the command. | `9b6fb71`, `7546e62` |
| 69.1 | Maintain the setup pause through active call reads. Discard stale results after hangup. | `e148017` |
| 69.2 | Apply the latest camera selection after setup verification. Never carry a deferred selection to another call. | `fcb51b3` |
| 69.3 | Retain unsuccessful in-call panel work, retry after camera verification and warn after three failed attempts. | `142d195` |
| 70 | After staging, before clearing the checkpoint and after final persistence, refresh all participating Nodes. Read the Primary only if every Node reports idle. Preserve receipts and withhold completion on busy or unknown activity. | `00106c8` |
| 71 | Scope prompt failures to the issued identifier. If the prompt and panel are both unavailable, retry the pending button with increasing delays up to 30 seconds. Destination repair still requires a fresh response. | `d000757`, `e02893b` |
| 72 | Clarify source revision naming and share the startup and call-entry interruption fixtures. Phase 70 shares the completion checks. | `a19ad8f`, `87452fc` |
| 73 | Verify that either Node starting to share interrupts Three-Way Split completion without losing receipts or repeating delivery. | `2844865` and this record |

## Ninth remediation cycle

Use the [qualification record](macro-hardware-qualification.md#ninth-review-qualification) for Two-Way and Three-Way installations with one release and fixed microphone streams. Assumptions remain Codec Pro, Codec Pro G2 or Codec EQ with AV Integrator on the Primary EQ, RoomOS 27.1.1 or later, cloud or premise registration and a link-local Catalyst 9K on IOS XE 17.15 or later.

**Current camera policy** supersedes the automatic video mute behavior in Phases 47.2 and 54.2. The Primary uses input 1 for fallback. It never changes outgoing video mute. If verification fails, warn and suspend unfinished setup. RoomOS can continue transmitting the selected source while the macro waits. Check the actual image at the far end.

| Phase | Behavior and regression evidence | Local commits |
|---|---|---|
| 61.1 | Recheck isolation after Remote Access even when call automation is blocked. | `114a6d8` |
| 61.2 | Recheck input 1 events arriving during the final source read. | `231f865` |
| 61.3 | Verify isolation throughout call setup. Resume unfinished steps without repeating completed actions. Hangup cancels the remaining work. | `bbf2426` |
| 61.4 | Leave video mute under user control across startup, call entry, ongoing calls, hangup and recovery. | `e86f45a` |
| 62.1 | Retry final fixed-view fallback reads. Accept late input 1 confirmation only for the owning mode. | `df8fbb6` |
| 62.2 | Preserve Presenter Track cleanup through connector loss and rejected Off commands. | `d2aeb6d` |
| 63 | Recheck activity through reveal and persistence. Keep the operation locked and restore the staged checkpoint when activity interrupts the final save. | `540eb4b`, `b1a1867` |
| 64 | Keep Retry Controls limited to panel recovery and persistence after a failed save. Invalidate dismissed prompts. | `a4929f4`, `615fc89` |
| 65 | Identify rejected Node recovery reads without exposing values. Document ownership and recovery helpers. | `7ea17d3`, `660e14b` |
| 66 | Share verified panel writes and simulated reveal failures. | `f1a9407`, `95e7ca2` |
| 67 | Exercise delayed Remote Access with either independent Node, Split recovery and calls starting during panel repair. | `af5c8c4` and this record |

## Eighth remediation cycle

The [qualification record](macro-hardware-qualification.md#eighth-review-qualification) covers Two-Way and Three-Way deployments with fixed microphone streams and one revision across codecs. Assumptions remain Codec Pro, Codec Pro G2 or Codec EQ with AV Integrator on the Primary EQ, RoomOS 27.1.1 or later, cloud or premise registration and a link-local Catalyst 9K on IOS XE 17.15 or later.

| Phase | Behavior and regression evidence | Local commits |
|---|---|---|
| 54.1 | Check camera isolation before the Remote Access gate. Keep automation blocked for active or unreadable sessions. | `f613ea1` |
| 54.2 | Recheck input 1 after a delayed mute. Resume verified setup and leave unmuting to the user. | `3b9d061` |
| 54.3 | Transfer an interrupted camera correction to the pending transition. Recheck the source on cancellation or timeout. | `7d7400e` |
| 55.1 | Verify fixed views after missing acknowledgements and delayed readback. Warn on Manual fallback to input 1. | `b7018b2` |
| 55.2 | Apply Manual tracking on fallback. Report unconfirmed tracking if Presenter Track cannot be disabled. | `093f3de` |
| 56.1 | Keep the staged target and Node receipts after failed Room Controls reveal and replacement. Withhold completion until verification. | `aaba194` |
| 56.2 | Keep the transition locked. Retry Controls rechecks the switch, receipts, peripherals, routing and activity before repairing the panel and completing persistence. It must never repeat PATCH, Prepare, Apply or audio setup. Check Again remains read-only. | `e4db783` |
| 57 | Recheck Node activity after rejected recovery reads. Reread after idle if interrupted. Block recovery for an unreadable setting while idle. | `6bfe48d` |
| 58.1 | Retire EndCall retries on the first positive call event, including during delayed Remote Access verification. | `f755fd1` |
| 58.2 | Suspend cleanup during a workspace request. Resume after cancellation only for the same call and participating Nodes, retaining the original sequence and attempt limit. | `a39e882` |
| 59 | Remove obsolete camera arguments, share fixed-view classification and normalize simulated connector status. | `88f96c3`, `9d47ba4`, `5403065` |
| 60 | Exercise partial combinations during Remote Access and recovery with stale prompts, busy rooms and missing switch evidence. Device checks remain pending. | `aa08169` and this record |

## Seventh remediation cycle

Use the [qualification record](macro-hardware-qualification.md#run-record) for Two-Way and Three-Way installations on Codec Pro, Codec Pro G2 and Codec EQ with AV Integrator on the Primary EQ. The test assumptions remain RoomOS 27.1.1 or later, cloud and premise registration, a link-local Catalyst 9K running IOS XE 17.15 or later, one release per workspace and fixed microphone stream assignments. Confirm the installed revision because guide downloads from main can differ from the local checkout.

| Phase | Behavior and regression evidence | Local commits |
|---|---|---|
| 46.1 | Keep camera isolation active during mode changes and verify the selected source. | `d7a3f20` |
| 46.2 | Verify camera safety across hangup and the next call, including Split. | `7b501c5` |
| 46.3 | Check fixed compositions. If restoration fails and input 1 is verified, select Manual and warn the user. | `06cc4bf` |
| 47.1 | Keep the Primary checkpoint through panel reveal and retain the exact Node receipts after completion. | `4449133` |
| 47.2 | At startup and call entry, correct an unsafe or unknown source to input 1. If input 1 cannot be verified, pause setup, request outgoing video mute, check its status and warn. Leave unmuting to the user. | `84f8f1e` |
| 48.1 | Invalidate outstanding availability checks when calls or presentation activity change. | `05ee6a2` |
| 48.2 | Read local activity again after remote responses before the first Apply and each permitted retry. | `55505b4` |
| 49 | During Node restart recovery, pause between writes when activity is busy or unknown. Repeat interrupted live setting reads after idle and preserve changes that differ from Combined overrides. | `0410b84` |
| 50.1 | Retry EndCall silently on affected Nodes only. Reuse the original sequence, limit delivery to three attempts and stop on a newer call. | `0b99fab` |
| 50.2 | Reserve a positive call identifier for startup cleanup. Verify local deactivation and a later call on the same Node. | `90bb35f` |
| 51 | Freeze the draft, await outstanding settings feedback and verify the displayed values before saving. Close, expiry and failed verification cancel the save. | `723989c` |
| 52.1 | Log Apply operation, Node, attempt and sanitized transport category. Exclude raw responses and credentials. | `6cc9716` |
| 52.2 | Share Apply and completion verification logic. Recheck ownership synchronously before acting on an asynchronous result. | `bd4b56b` |
| 53 | Exercise recovery for both partial combinations and renewed readiness after blocked sharing. All five runtime modules passed syntax checks. Physical qualification remains pending. | `d28ff70` and this record |

### Seventh review recovery decisions

- The Primary stages the target in `DWS_State` with `PENDING.finalizing` set to true. Startup recovers the previous membership and checks the same operation. A second save clears `PENDING` after reveal and retains the record as `LAST_PRIMARY`. Startup can use this evidence if camera verification fails after an unsuccessful checkpoint repair. Check Again remains read-only.
- Main video mute and status readback use the [Cisco RoomOS API reference](https://www.cisco.com/c/dam/en/us/td/docs/telepresence/endpoint/roomos-2602/api-reference-guide-roomos-2602.pdf#page=433). The presentation channel remains independent. The macro never issues an automatic video unmute. Verify command behavior, timing and far-end visibility on the installed build.
- A Composed status alone cannot identify the individual images. Check all fixed views at the far end. Tracking sequence history remains local to the running Node.

## Sixth remediation cycle

All 331 installer tests passed, including 203 workspace tests, nine SAM tests and 15 Webex Catalyst tests.

The [qualification record](macro-hardware-qualification.md#run-record) retains the Two-Way and Three-Way hardware, RoomOS, IOS XE and registration assumptions below. Keep one release across all codecs and fixed Ethernet microphone stream assignments.

| Phase | Behavior and regression evidence | Local commits |
|---|---|---|
| 38.1 | Schedule HTTP acknowledgement, Node delivery, device effects and receipt visibility independently. | `4484004` |
| 38.2 | Share time across codecs. Expire readiness while the switch response is delayed and run earlier deadlines before short retries. | `67622fe` |
| 39.1 | Reject superseded camera reads through state save and Room Controls reveal. Restore the Primary checkpoint and withhold success if verification fails. | `9359ee9`, `d365d17` |
| 39.2 | Verify manual camera corrections, bound retries and display a persistent alert on failure. | `f601f45` |
| 40.1 | Check stable isolation and participant activity before initial Apply. Preserve evidence when no delivery occurred. | `8aa9067` |
| 40.2 | Retry only explicit HTTP 429 or 503 rejections after rechecking operation ownership, camera and every participant. Keep uncertain delivery locked. | `2d851a5` |
| 41.1 | Order tracking by call and command sequence. Ignore duplicates, superseded selections and commands arriving after EndCall. | `f033346` |
| 41.2 | Finish outstanding Node tracking writes before later selections, cleanup and workspace Apply. Keep retries silent. | `162deea` |
| 42 | Keep audience monitoring active during delayed presenter stream availability. Restore audience monitoring if presenter meter startup fails. | `664e28f` |
| 43 | Finish previously issued Advanced Settings widget writes before a new session paints shared controls. | `658b5aa` |
| 44 | After interrupted Combine, wait for idle and restore only settings that still match Combined overrides. Preserve other live values. Normal Split restores the complete snapshot. | `d20b9b8` |
| 45 | Restart during partial Combine and Split following a blocked retry. Confirm Check Again issues no Apply or switch write. All five runtime modules passed syntax checks. Physical qualification remains pending. | `040b330` and this record |

### Sixth review recovery decisions

- Closeup, Group and EndCall use `DWS4:Track:<call>:<sequence>:<command>`. The Primary orders calls locally. Retries reuse the original sequence. The Node remembers the latest selection and closed call in memory for the current runtime. A restart clears that history.
- A Node restarting with an authorized Split snapshot checks volume, standby, halfwake, each presentation input and the RoomOS ultrasound limit separately. If a live value is unreadable, retain the snapshot and withhold readiness. A value identical to a Combined override cannot be distinguished from an intentional manual choice of the same value.
- A presenter meter failure leaves the verified audience profile eligible for camera selection. Retry presenter monitoring up to three times at three-second intervals, then listen for another matching connection event. Preserve mute and reinforcement routing.

## Fifth remediation cycle

All 314 installer tests passed, including 186 workspace tests, nine SAM tests and 15 Webex Catalyst tests.

The [qualification record](macro-hardware-qualification.md#run-record) covers Two-Way and Three-Way workspaces, Codec Pro, Codec Pro G2 and Codec EQ with AV Integrator on a Primary EQ, RoomOS 27.1.1 or later, cloud and premise registration and a link-local Catalyst 9K on IOS XE 17.15 or later. Use one release across the workspace and keep Ethernet stream assignments fixed. Confirm the installed revision because the guides may fetch a different revision from main.

| Phase | Behavior and regression evidence | Local commits |
|---|---|---|
| 31 | Deliver events to concurrent subscribers, support unsubscribe and advance virtual time through ordered, cancelled and nested deadlines. | `e1056ad`, `4fad445` |
| 32 | Recheck camera ownership after the operation lock clears. Verify isolation before every PATCH and Apply. During completion allow only Primary audience input 1 and the verified Primary presenter. Recheck changes during the state save. | `987124f`, `3a2c3ed`, `cea65f0` |
| 33 | Recheck all participants after final routing reads. Refresh settings on Apply. Distinguish captured settings from authorized overrides and prioritize persistence failures over Busy. | `9c8d5a1`, `540ad5a`, `1379b4f`, `8aeddcd` |
| 34 | Preserve audience monitoring during presenter loss. Retry a failed meter restart up to three times at three-second intervals and accept a later matching reconnection. Recover unresolved groups separately. Revalidate speaker activity after tracking commands. | `aab2c01`, `ec077dc`, `01f97dc`, `e1d518c` |
| 35 | Require unique output 2 evidence for reinforcement. Read back each applicable output delay and retry unconfirmed delay changes on an unchanged save. | `d8f3360`, `a2a1c98` |
| 36 | Limit failed PIN, panel and prompt operations to the originating settings session. Retry unconfirmed tracking delivery and failed local tracking steps silently while retaining the selected Primary view. | `da6150a`, `33d8577`, `312647f` and the Node retry revision |
| 37 | Exercise camera loss during PATCH backoff and restart with one applied Node and one failed capture. Core, Node, Audio, Images and Validation passed module syntax checks. Physical qualification remains pending. | `5357636` and this record |

### Fifth review recovery decisions

- A Node saves the original settings with `CAPTURED_OPERATION` before authorizing overrides. If that record survives a restart, the Node reports Failed for that Apply and leaves the live configuration untouched. The Primary stays locked for administrator investigation. Check Again reads status without replaying Apply.
- When authorization is saved, the capture marker is cleared. A Split record that still has settings must then be treated as potentially interrupted configuration. The Node waits for verified idle before restoration. A successfully saved Busy record discards unused settings. If persistence fails, recovery can only use the last durable record.
- If Closeup or Group delivery fails, retry only the affected Nodes after 500 ms and then 1 second. Stop on success, a new mode selection, hangup or a workspace change. Keep failures in the macro log without a user alert. A successful Message.Send response confirms delivery only. If a local SpeakerTrack command fails, the Node independently retries the unfinished step on the same schedule. A new tracking selection, EndCall or workspace Apply cancels pending local retries. The hardware check must verify actual tracking behavior.

## Fourth remediation cycle

All 290 installer tests passed, including 163 workspace tests, eight SAM tests and 15 Webex Catalyst tests.

The Primary and Nodes run the same release. Ethernet microphones retain their installed stream assignments. The [hardware qualification record](macro-hardware-qualification.md#run-record) lists the Two-Way and Three-Way device, software and registration assumptions.

| Phase | Behavior and regression evidence | Local commits |
|---|---|---|
| 24 | While membership is uncertain, allow only Primary audience input 1 and the verified Primary presenter camera. Check isolation before PATCH and before resuming changes. Invalidate final routing verification on a late source change. Check Again remains read-only. | `c2f7d86`, `08889dd`, `8a22be8` |
| 25 | Recheck all participants after Apply and the Primary checkpoint. Discard an unused Combine snapshot when the Node becomes busy before overrides. On restart, poll every three seconds until the Node confirms idle before restoring interrupted settings. A Busy receipt still blocks the operation. | `f13efee`, `9e8ad42` |
| 26 | Clear stale activity and queued callbacks on microphone loss. Keep verified audience monitoring active when the known presenter disconnects. Retry setup up to three times at three-second intervals and listen for a matching return. Recheck audience mute when the presenter first connects. | `cffd1cf`, `027a96b`, `ec14fcd` |
| 27 | Verify input 416 ownership, Direct mode, output 2 connection, gain and disconnection. Derive restored controls and monitored zones from observed microphone routing. Leave partial or foreign ownership unconfirmed. | `2ec38c8`, `2c3dc11` |
| 28 | Keep feedback retries tied to the original call and panel. Serialize Advanced Settings feedback so rapid edits and failures from a closed session cannot overwrite the current display or lock a new session. | `43ddf64`, `94e3e86` |
| 29 | Test the same idle, busy and unknown decisions in both macros and remote XML. Distinguish a present, absent, expired or unconfirmed validation helper during bounded cleanup. Verify a single Catalyst save POST. | `5fa2d43`, `14462f6` |
| 30 | Exercise speaker loss in a shared zone and rejected camera correction in both topologies. Core, Node, Audio, Images and Validation passed module syntax checks. The full simulated suite passed. Physical qualification remains pending. | `d68e837` and this record |

## Third remediation cycle

All 271 installer tests passed, including 145 workspace tests, seven SAM tests and 15 Webex Catalyst tests.

The fixed microphone assignments and same-release requirements below still apply. Each component has its own local commit. The [workspace tests](../installer-site/test/workspace-writes.test.js), [SAM tests](../installer-site/test/audio-monitor.test.js) and [Webex Catalyst tests](../installer-site/test/webex-catalyst.test.js) exercise the following cases. Core, Node, Audio, Images and Validation passed module syntax checks.

| Phase | Behavior and regression evidence | Local commits |
|---|---|---|
| 16 | Reject malformed connector names. Recover both microphone labels after failed visibility updates. Keep the known presenter input reserved when the microphone disconnects so audience controls remain independent. | `2fa61db`, `1d91902`, `2248867` |
| 17 | Stop obsolete routing writes after hangup, including work waiting on inventory. Preserve hangup during startup. Reject earlier calls' panel and widget events and remove the current controls even when the extension list is unavailable. | `42e40fa`, `eef5345`, `333c063`, `0c38944` |
| 18 | Check inherited video sources at startup and call entry. During partial Combine, reset an independent camera or unverified composition to input 1. Block completion on later source drift and verify Primary repair on Continue. | `29075e8`, `073f17c` |
| 19 | Recheck every participating room after the Nodes checkpoint. Have each Node check calls and sharing before overrides. Test a busy Node alongside a Node that already applied the request. | `003f44a`, `abf2584` |
| 20 | Reject unreadable widget inventory. Verify destination controls while hidden, restore Check Again after failure and repair visibility after a successful state save. | `e15fa4e`, `a55d93c` |
| 21 | Retire obsolete meters before resolving a new profile. Ignore muted or unknown groups. Resume the current profile when a configured microphone returns during the same call. | `7f63f16`, `fdb248e`, `da41c7b` |
| 22 | Recheck the helper after a late receipt write. Verify temporary record removal and bound retries after ignored or rejected deletes. Confirm a single Catalyst save POST. | `1df9304`, `04636d0` |
| 23 | Use the same Ethernet identity checks for presenter routing and remaining audience verification. Require microphone requests to specify group, enabled state and control origin. | `20b9147`, `e1225b3` |

### Integration and recovery decisions

- In-call panel and widget IDs carry a per-call suffix. External integrations must use the IDs in the current extension inventory. Workspace and Advanced Settings IDs are unchanged.
- If activity blocks delivery before any Apply, the Primary saves a Switch checkpoint. Continue requires fresh readiness and idle rooms. If the checkpoint cannot be confirmed, recovery stays conservative.
- If a Node receives Apply and detects a call or sharing, it consumes the request and returns a Busy receipt for that operation. The Primary identifies the Node and stays locked. Check Again reads the same operation without replaying Apply. A Busy receipt requires administrator investigation even after the room becomes idle.
- Validation cleanup verifies each removal up to three times. A persistent failure leaves cleanup unconfirmed and requires inspection through Webex.

## Second review scope

- **Fixed microphone assignments.** Each Ethernet microphone keeps its installed stream assignment. SAM resolves connectors when setting up a profile. A disconnect and return on the same connector remains in scope, as does peripheral migration during Combine and Split. Implemented in `2b5a8c6`.
- **One release per workspace.** The Primary and all Nodes run the same release. Each participating Node must still confirm readiness and return the receipt for the current operation. Implemented in `ebed0e9`.

## Second remediation cycle

Each component was committed independently. The [workspace tests](../installer-site/test/workspace-writes.test.js), [audio tests](../installer-site/test/audio-monitor.test.js) and [Webex Catalyst tests](../installer-site/test/webex-catalyst.test.js) use simulated I/O. The five reviewed macro files passed module syntax checks. The [Cisco RoomOS 27.1.1 reference schema](https://raw.githubusercontent.com/cisco-ce/roomos.cisco.com/master/schemas/27.1.1%20December%202026.json) was used to check command and status paths. Device response shapes, timing, actual audio and camera behavior remain unqualified.

| Phase | Priority | Work | Acceptance criteria | Local commits |
|---|---|---|---|---|
| 6 | P0 | Microphone routing and mute preservation | Verify the four steps below across both control paths. | `15f45be`, `a307959`, `0279f33`, `5acd303`, `b0122ff` |
| 7 | P0 | Transition authorization and completion | Recheck calls and sharing on every participating codec before each PATCH attempt. Before saving completion, verify current VLANs, exact Node receipts, peripheral roles and Primary routing on normal, resumed and restarted operations. | `087fc8d`, `81f46b3`, `a6f28e0` |
| 8 | P0 | Node restoration and Split recovery | Reject invalid saved settings before applying overrides. Test a missing stationary presenter microphone separately from migrating peripherals. Complete with a warning only when the remaining routes are verified. | `d2df692`, `7b52aed` |
| 9 | P1 | SAM startup recovery | After a failed Setup or Start, a valid profile restores the callback and expected meters during the same call. Stop leaves no meters or subscriptions behind. | `9f94c24`, `d3dfe2c` |
| 10 | P1 | Call lifecycle | Recover from a transient Remote Access read failure. Prevent delayed call work from changing a subsequent call or workspace. | `96b963a`, `544e1b5` |
| 11 | P1 | Camera and UI consistency | A rejected camera command leaves controls consistent with the actual mode. Check manual input selection in partial combinations, panel and widget readback, and controller identity for Advanced Settings. Allow anonymous interaction only when the entire session lacks an ID. | `4c1e432`, `85057ea`, `7ace9f0`, `28b7d47` |
| 12 | P2 | Configuration persistence | Preserve installer-generated fields when saving. Retry unapplied settings even when the saved value is unchanged. | `9e06445`, `0dcb3a5` |
| 13 | P2 | Validation helper cleanup | After expiry or cancellation, a late result write leaves no temporary record. Retain the single Catalyst save guarantee. | `4888e69` |
| 14 | P3 | Core responsibilities | Separate workspace, call, audio, camera, UI and persistence responsibilities within the existing deployment files. Preserve the regression suite. | `5878545`, `40380c6`, `bcd3c31`, `31c2ac4`, `f411c7e`, `dd14fe2` |
| 15 | Release | Hardware qualification | [Checklist prepared](macro-hardware-qualification.md). Physical runs and observed results remain pending. | `6d2ed92` |

### Phase 6 steps

| Step | Change | Verification |
|---|---|---|
| 6.1 | Compare requested microphone availability with actual connector ownership. | For every audience and presenter toggle combination, report Off only when the corresponding DWS audio path is verified disconnected. Surface unknown routing explicitly. |
| 6.2 | Verify uncertain connector writes and rollback. | Simulate a successful device write followed by a lost response, including a failure partway through a group change. Verify the resulting routing and controls. |
| 6.3 | Preserve microphone availability across an active-call macro restart. | Restart with either or both microphone groups disabled. Keep them disabled for that call and restore defaults on the next new call. |
| 6.4 | Reject obsolete microphone controls. | Deliver delayed button and widget events after hangup and Split, including commands already queued. Confirm no connector changes. |

**Phase 8 decision.** If a stationary Ethernet presenter microphone is absent after the switch and participating Nodes finish Split, verify the remaining Primary audience connectors and output routing. Complete Split with a warning only when the evidence is complete. A microphone on the wrong codec or an unverified route keeps the operation pending. The three-minute pause and read-only recheck for missing migrating peripherals remain unchanged.

## First review priorities

The order follows [section 5 of the review](macro-code-review.md#5-recommended-remediation-order). **Implemented** means the change has code and simulated regression coverage. Physical validation remains outstanding.

| Priority | Review finding | Status | Remaining work or evidence |
|---|---|---|---|
| P0 | 1.1 RESTCONF failures and retries | Implemented | Exercise timeout, partial port changes and readback on a Catalyst switch. |
| P0 | 1.2 Node acknowledgements and operation tracking | Implemented for Combine and Split | Verify delivery, lost responses and restart recovery on each participating codec. Keep non-transition commands in the Node checks below. |
| P0 | 1.3 Selection and availability checks | Implemented | Confirm a new call or local presentation prevents a change in an occupied room. |
| P0 | 1.4 Camera isolation | Implemented | `fd960fa` and `b5be304` restrict both control paths to active membership. Use the matrix below. |
| P1 | 1.6–1.7 Peripheral monitoring and verified completion | Implemented | Repeat Combine and Split with missed events, late arrivals and disconnects. Verify role and profile readback. |
| P1 | 1.8 and 3, SAM lifecycle and call profiles | Implemented | `a520320`, `73b8b4c` and `bcec847` serialize meter operations, rebuild call profiles and guard Remote Access. `572e5d5` tests Core and SAM together. Phase 157 covers threshold boundaries, voice gating and callback failures. |
| P1 | 1.5 Automatic Microphone Ducking | Retired | `ee0741a` removes ducking from the web installer and generated settings. |
| P1 | 3, Node state and delayed configuration | Implemented | `3e9397d` saves room settings before overrides, restores them on Split and limits WebView to the alternate experience. Phases 138, 141–146 and 151 cover idle recovery, control sessions and standby ordering. |
| P2 | 2.2 Duplicated controls | Implemented | `73b8b4c` and `b5be304` use common audio and camera operations for action buttons and widgets. |
| P2 | Advanced Settings | Implemented | `94e2ed6` enforces a PIN session, isolates pending edits and applies settings after persistence succeeds. |
| P2 | 2.4, 3 and 4, validation and failures | Implemented | `20dd7c5` checks configuration, Node destinations and EQ licensing. `e9d8124` checks activity XML. `6345520` handles device write failures and presenter routing. Phases 136–137 and 139–140 cover entry-point failures, Remote Access and ambiguous XML. Phases 153–156 cover transition prompts and alerts. |
| P2 | Installer validation | Implemented | `2a6e6fe` retries publication of filtered results after a Catalyst save. The Webex regression test forces three publication failures and checks for one POST. |
| P3 | 2.1 and 2.3 Core responsibilities and profiles | Implemented | `3016a98` separates panel templates and persistence, escapes aliases and checks UI writes. `73b8b4c` separates physical membership from microphone availability. Deployment files remain unchanged in number. |
| P3 | Image integrity | Implemented | `2cba255` verifies all eight PNGs outside RoomOS. |

## Camera isolation acceptance checks

Use `participatingNodes(DWS_CUR_STATE)` to determine which Node cameras belong to the active workspace. Verify the connector list passed to `Video.Input.SetMainVideoSource` from both `registerWorkspaceListeners()` control paths. Exercise All Rooms Equal, Rooms and Presenter, and the fallback when Presenter Track is unavailable.

| Installed topology | Workspace state | Allowed audience connectors | Excluded Node connector |
|---|---|---|---|
| Two-Way | `Combined Node1` | 1, 2 | — |
| Three-Way | `Combined Node1` | 1, 2 | 3 |
| Three-Way | `Combined Node2` | 1, 3 | 2 |
| Three-Way | `Combined All` | 1, 2, 3 | — |

- Add the configured Presenter Camera only when available and requested. An unavailable presenter must leave a valid fixed audience view. Verify that microphone events cannot override Fixed Camera Mode.
- After a reset, verify that selecting the same camera again works. Check that Split rejects delayed commands from the prior Combined Operation.
- On devices, place distinct live views in all rooms. Inspect local output and far-end video during each partial combination. Confirm the independent workspace retains its own controls.

## Implemented transition lifecycle

| Phase | Local commit | Behavior to preserve |
|---|---|---|
| 1 | `1ccbf1e` | Propagate failures and bound retries. After an ambiguous PATCH, verify every affected port. Retry only when all original VLANs are confirmed. |
| 2 | `b9a6f1b` | Freeze membership, bind confirmation to the request and serialize transitions. Recheck the Primary and every participating Node for calls and sharing before switching. |
| 3 | `8d2f893` | Require fresh readiness from each participating Node before VLAN changes. Match each result to the command after local configuration and state save. Keep uncertain operations locked. |
| 4 | `eac81a3` | Use DWS4 readiness and verify unique device identities, destination codecs and Navigator roles. Combine waits while devices are missing. Split pauses after three minutes. Restore `Minimum1` when the Node verifies its Controller. |
| 5 | `282d7e1` | Keep the last completed state and a pending record in `DWS_State`. Reconcile after a Primary codec reboot or macro restart before accepting another transition. |

### Recovery decisions

| Evidence on restart | Primary behavior |
|---|---|
| Original VLANs and Node states verified before Apply | Clear the interrupted request automatically once idle. |
| Target VLANs verified and the checkpoint proves no Apply was sent | Offer Continue. Obtain fresh readiness and recheck VLANs and availability before the first Apply. |
| Target VLANs and exact Node results verified | Finish remaining Primary work automatically once idle. Verify peripherals before committing the destination state. |
| Missing, conflicting or ambiguous evidence | Keep transitions blocked. Check Again reads status without replaying changes. Never resend an Apply that may have reached a Node. Invalid saved records require administrator investigation. |

The [workspace tests](../installer-site/test/workspace-writes.test.js) exercise these decisions with simulated xAPI calls and generated state imported into a fresh Primary runtime. The Phase 5 run passed 196 tests across the installer suite, including 84 workspace tests.

### Related audio work

Presenter Reinforcement routes presenter audio to local loudspeakers. The installation setting, live routing in both workspace states and saved input gain were addressed in `7e1793a`, `a022723` and `a1053e9`. The connection from input group 416 to output group 2 defaults to −20 dB and accepts −54 through 0 dB.

Automatic Microphone Ducking is retired. The web installer offers Presenter Reinforcement for USB and analog sources and writes `REINFORCEMENT` and `REINFORCEMENT_GAIN`. The [README](../README.md) still describes ducking and is being edited separately. Earlier guides may use the older audio library name.

## Operating decisions

- **Node restoration.** Install in Split. A Node saves its volume, standby control, halfwake mode, applicable presentation inputs and RoomOS ultrasound limit before applying Combined overrides. A Combined restart requires that saved snapshot. Missing or invalid settings block commands. There is no migration for a Node updated while Combined.
- **Advanced Settings.** Opening a PIN challenge does not authorize edits. A matching response starts a controller session. An identified session requires the same controller ID through close or save. A session without an ID accepts only unidentified events. Controllers that omit their IDs cannot be distinguished from one another. Five minutes of inactivity, closing the page, saving or beginning a transition discards the session. Audience high thresholds are limited to 21 through 100 so they stay above the low threshold of 20. Primary delay is limited to 0 through 290 ms and applies when Combined.
- **Fresh installations.** The [native library migration](native-libraries/README.md#installation-scope) requires current switch port names, named Node screens, explicit Software Experience and a Primary reinforcement setting.
- **Transport.** Node requests use the configured host and standard HTTPS port. The Catalyst endpoint remains link-local. Basic authentication, device-local credentials and disabled certificate verification remain deployment risks. Result diagnostics use fixed error categories. A validation job that cannot publish after bounded retries expires or is cleaned up by the installer.

## Remaining checks by macro

Use Two-Way and Three-Way rooms with Codec Pro, Codec Pro G2 or Codec EQ, AV Integrator on the Primary EQ, RoomOS 27.1.1 or later and a link-local Catalyst 9K running IOS XE 17.15 or later. Record cloud or premise registration, exact builds and software experience with each result.

- **[Core](../macros/DWS_Core.js)** — Run the camera matrix with distinct live feeds. Test Presenter Track detection, the 3.2-second camera hold and six-second audience hold. Check Remote Access status with multiple sessions, call cleanup and consecutive calls. Confirm a failed EQ option read blocks startup.
- **Room Controls and Advanced Settings** — Use RoomOS and MTR controllers. Confirm alias rendering, PIN response and page-close identifiers, cross-controller isolation, timeout and relock. Verify the saved gain and delay after a restart. Exercise rejected panel saves and delayed device commands.
- **[Node](../macros/DWS_Node.js)** — Exercise single and dual screens, alternate-experience WebView cleanup, delayed camera and standby messages, Combined restart and interrupted Combine. Compare restored settings to the room's original values. Confirm Navigator roles and minimum profiles after rapid transitions.
- **[Audio](../macros/DWS_Audio.js)** — Test microphone disconnect and return on the same connector, missing microphones, voice activity, both groups disabled, the no-presenter case and a failed meter start. Check actual reinforcement levels in Split and Combined. Use the [SAM tests](../installer-site/test/audio-monitor.test.js) for simulated cases.
- **[Validation](../macros/DWS_Validation.js)** — Repeat the [publication failure tests](../installer-site/test/webex-catalyst.test.js) through Webex. Check timeout, authorization and malformed responses, the single Catalyst save and removal of temporary records.
- **[Images](../macros/DWS_Images.js)** — Verify rendering on Navigators. The [asset test](../installer-site/test/macro-images.test.js) checks dimensions, chunk checksums and decompressed scanlines.

## Maintaining the plan

Update the relevant row when work lands. Record the commit, regression evidence and remaining device checks. Keep the [original findings and reproductions](macro-code-review.md) as the historical record. Use the [device validation list](macro-code-review.md#remaining-device-validation) and [runtime contract](post-deployment/runtime.md) when recording physical results, including topology, software versions and observed behavior.
