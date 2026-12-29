# Post Deployment validation matrix

The Divisible Workspace Blueprint [functional specification](../post-deployment-validation.md) defines the actions. This matrix defines the results the [engine](implementation.md) must collect. Apply it to Cloud and Local. Each reading still requires qualification against the selected release. An implementation gap never silently changes the classification.

| Class | Evidence required |
| --- | --- |
| A | Required Automated Check. Only complete, current, identity-matched device evidence can pass. |
| C | Confirmable Check. Prefer electronic evidence. If the specified reading is genuinely unavailable on the qualified combination, document the reason and the technician’s corresponding direct observation. |
| T | Technician Confirmation. Require the observed physical or far-end result even when device evidence is positive. |
| W | Advisory Check. A warning remains visible and does not prevent verification. |

An expired token, wrong device, transient failure, missing inventory or contradictory result never authorizes a manual override. Each row applies once per indicated subject and scenario. Use only applicable design branches. The [eight check statuses](../post-deployment-validation.md#check-outcomes) describe progress separately from class.

## Readiness and setup

| ID | Class | When and where | Passing evidence |
| --- | --- | --- | --- |
| R01 | A | Every Codec at entry and reconnect | Reachable, serial and role match the reviewed Device Scope, selected experience and release match the installation. |
| R02 | A | Every Codec | Staging readbacks, fresh startup evidence from Deployment, active DWS_Core on the Primary and DWS_Node on each Node, and a running runtime confirmed. DWS_State remains inactive. Use a qualified live signal after reconnect. |
| R03 | A | All Codecs before tests, transitions and final handoff | No active calls. During the planned call use C01 instead. |
| R04 | C | Before transitions and handoff | Sharing inactive, or technician verifies locally that no workspace is presenting. |
| R05 | A | All Codecs before first Combine | Split on every Codec. Complete fresh Split Inventory agrees with reviewed assignments. Known identities are unique. |
| R06 | C | Primary at readiness and transitions | Room Controls available, correct action and current state displayed. If the widget cannot be read, inspect the Navigator. |
| R07 | W | Primary | Carry forward local switch registration evidence. Warn if the expected ControlSystem registration remains unconfirmed. |
| R08 | T | Preparation | Technician has access to the spaces, controls and applicable test equipment. Participant availability is required at C02 only. |
| P01 | C | Primary in Split, all designs | Correct Presenter Camera, connector and camera control. Presenter Track configured and available. If unreadable, inspect setup on site. Recheck after changes. |
| P02 | T | Primary in Split | [Walk test](../post-deployment-validation.md#presenter-track-configuration) passes for entry, framing, traversal, exit and audience movement. Detection readings support this observation. |
| P03 | W | Node with requested independent tracking | Offer optional setup guidance. No Node tracking requirement for combined automation. |

## Transitions

Run the [ordered scenarios](../post-deployment-validation.md#required-room-sequence) with these distinct occurrence keys. Each tuple is ordered Primary, Node 1, then Node 2 if present. Node values are deliberately less specific than Primary values.

| Topology | Occurrence | Required state | What follows |
| --- | --- | --- | --- |
| Two-Way | N1 | Combined Node1, Combined | All-rooms call then S1 |
| Two-Way | S1 | Split, Split | Final checks |
| Three-Way | N1 | Combined Node1, Combined, Split | Isolation then S1 |
| Three-Way | S1 | Split, Split, Split | N2 |
| Three-Way | N2 | Combined Node2, Split, Combined | Isolation then S2 |
| Three-Way | S2 | Split, Split, Split | ALL |
| Three-Way | ALL | Combined All, Combined, Combined | All-rooms call then SALL |
| Three-Way | SALL | Split, Split, Split | Final checks |

| ID | Class | When and where | Passing evidence |
| --- | --- | --- | --- |
| M01 | A | Every transition, all Codecs | Fresh identity and state tuple matches the occurrence. No live evidence contradicts the saved state. |
| M02 | A | Every tracked Audience Microphone | Correct serial appears connected at the expected Codec and no longer at the former Codec after movement. Original Primary and unselected devices stay put. |
| M03 | A | Every managed Room Navigator | Expected ID on the correct Codec in the correct role. Verify both departure and arrival when migrating. Apply [experience and wiring rules](../post-deployment-validation.md#combine-and-split-validation). |
| M04 | T | Controllers and schedulers including standalone devices | Combined control, Teams Node restriction, booking or independent use matches the reviewed design. Confirm normal use again on Split. |
| M05 | C | Cameras and speakers | Camera stays local and speakers follow reviewed wiring. Use direct observation of routing if telemetry is unavailable. |
| M06 | T | Each Combine | Check Node aliases and state where displayed, appropriate controls and applicable Cisco Rooms banner. No Teams banner requirement. |
| M07 | T | N1 and N2 in Three-Way only | Unselected workspace has independent controls, normal displays and audio, no combined notification or media contribution. Inspect visible source routing. Reserve partial in-call compositions for lab tests. |
| M08 | A | Every Split | Fresh complete inventory restores original Codec identities, peripheral assignments and roles. Unknown or duplicate migration evidence cannot pass. |
| M09 | C | Every Split | Original independent audio routing restored, combined paths removed, Primary Output Delay back to Split value. Confirm on site if settings cannot be read. |
| M10 | T | Every Split | Independent audio heard in each workspace with no leakage. |
| M11 | C | Every Split | Combined video matrix removed, independent camera and local presentation available. If unreadable, inspect local routing and picture. |
| M12 | T | Every Split | Local camera, screens and optional confidence output operate independently. Present from each Node. Check no leaked picture, stale banner or combined controls. |

Standalone schedulers outside Codec inventory are covered by M04. M03 never requires a standalone panel to appear as a Codec peripheral. A missing managed device cannot be reclassified as standalone to bypass a failure.

## All-rooms call

Run once in Two-Way N1 or Three-Way ALL. The technician starts and ends the call. Split recovery remains accessible after the call and sharing end even if media checks failed.

| ID | Class | When and where | Passing evidence |
| --- | --- | --- | --- |
| C00 | T | Before call, if Presenter Reinforcement configured | Intended local coverage, no unintended playback, feedback, distortion or excessive delay. |
| C01 | A | Start and replacement call | Primary has an active call and Nodes have no independent calls. |
| C02 | T | Start and replacement call | Technician confirms intended participant, appropriate in-call controls and configured camera default. |
| C03 | T | Once per workspace | Normal speech heard clearly at the far end. Return audio audible through intended speakers. Check reinforced presenter audio if applicable. |
| C04 | T | Same speaking pass as C03 | Remote participant sees that room’s Audience Camera with automation enabled. No false switch to another room. |
| C05 | C | Primary Output Delay | Record initial and final values, read from settings or confirmed manually on the Navigator. The installer makes no adjustment. |
| C06 | T | Across workspaces | Technician confirms synchronized output while remote participant speaks, including after any manual adjustment. |
| C07 | T | Each applicable microphone control combination | [Microphone controls](../post-deployment-validation.md#in-call-microphone-controls) produce the expected remote audio and camera response. Restore controls. Omit presenter toggles with None. |
| C08 | T | Assigned Presenter Microphone | Detection plus presenter speech selects the presenter. Audience speech produces the correct combined view. Confirm return to audience when presenter leaves and audience speaks. |
| C09 | T | Each fixed composition, including with None | Correct participating views, presenter included only when requested, no missing or extra tile, composition holds during speech. |
| C10 | T | Camera mode controls | Disable, select manually, re-enable and demonstrate automatic switching. |
| C11 | C | Each installed display path | Screen routing matches [Primary outputs](../post-deployment-validation.md#displays-and-content-sharing). Compare pictures directly if no readable matrix. |
| C12 | T | Every installed display, including confidence output | Correct order and stable participant and content layout before, during and after sharing. |
| C13 | C | Start, stop and resume sharing | Status follows requested sharing state, or technician confirms the corresponding controls and visible change. |
| C14 | T | Both directions | Remote and local recipients see intended content. Verify content audio when applicable and return to meeting layout on stop. |
| C15 | T | Participating Node during Primary presentation | Connecting a source leaves distributed video and meeting intact and sends no unintended content. |
| C16 | T | Call end | Primary Audience Camera and Room Controls return. Temporary call controls clear. Check R03 and R04 before final Split. |

## Completion rules

1. Expand the full expected set from the reviewed design before counting passes. Missing rows remain Not Started. Never treat an empty result set as success.
2. Require R01–R05 at initial readiness. Re-evaluate identity, runtime and activity when context changes. Compare current state with the active occurrence on resume, even if it is Combined. Never force an initial Split to resume.
3. Keep partial and final Split results distinct. Count one current result per subject and occurrence. A check in progress, unavailable, failed or awaiting action stays outstanding. Exclude design-inapplicable rows from the denominator. Count advisory warnings separately.
4. To verify, every applicable A, C and T result must pass, including every required restoration. Reconfirm final identity, idle conditions, Split tuple and restored inventory. If observations have gone stale, refresh them before enabling Finish. Block on changed, contradictory or unavailable required evidence. Show Validation Incomplete with the last observed state until these conditions hold.
5. Example: if Node 2 still reports Combined after SALL, M01 fails even when all microphones have returned. Keep prior valid S1 and S2 results, show recovery, then refresh SALL and dependent checks. A corrected result replaces that failure in the report.

## Coverage by work item

Use the [delivery plan](delivery.md) for prerequisites and the [test plan](test-plan.md) for the complete procedures. AT03 exercises completion rules across every row. Hardware runs must exercise all rows applicable to their design.

| Checks | Work items | Main regression cases |
| --- | --- | --- |
| R01–R08 | PD-01, PD-02, PD-04, PD-06, PD-07, PD-12, PD-13 | AT01, AT02, AT04, AT05, AT13 |
| P01–P03 | PD-09, PD-14 | AT06 |
| M01–M08 | PD-08, PD-10, PD-15, PD-19 | AT04, AT07, AT08 |
| M09–M12 | PD-15, PD-17, PD-18 | AT10, AT12 |
| C00, C03, C05–C07 | PD-17 | AT10 |
| C01, C02, C16 | PD-16 | AT09 |
| C04, C08–C10 | PD-09, PD-11, PD-18 | AT06, AT11 |
| C11–C15 | PD-18 | AT12 |
