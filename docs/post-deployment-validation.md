# Post Deployment functional specification

This specification covers new Two-Way and Three-Way installations of the Divisible Workspace Blueprint. It records agreed behavior for the web installer. Implementation is pending. Start with the [implementation specification](post-deployment/implementation.md) for engineering scope, delivery order, and acceptance criteria.

## When an installation is verified

[Primary](primary-codec-deployment.md) and [Node](node-codec-deployment.md) staging and startup checks establish Deployment success. A skipped, failed, or unfinished required Post Deployment check leaves the installation deployed with validation incomplete. Only a successful Post Deployment completes [Deployment Verification](../GLOSSARY.md#installer-workflow).

## Who performs each check

- The technician initiates every Combine and Split, including recovery, from Room Controls on the Primary Room Navigator. The Primary Codec coordinates the change. See the [verification decision](adr/0004-verify-room-operation-after-deployment.md).
- The installer reads Codec identity, activity, Workspace State, and peripheral evidence where available. It identifies unavailable readings explicitly. Cloud Workflow uses Webex APIs exclusively. Local Workflow uses direct Codec sessions.
- The technician checks the physical results in the rooms and confirms media quality with a remote participant during a test call.
- Both workflows cover Cisco Rooms Experience and Microsoft Teams Rooms Experience. Apply experience-specific checks only for a compatible release. Deployment [loads runtime macros from main](../installer-site/src/macro-source.js) and [checks their compatibility](../installer-site/src/plan.js). A local macro revision or simulator result alone cannot establish release support.

## Guided validation

Start with a preparation checklist. Confirm access to all physical workspaces and the Primary Room Navigator. Arrange a remote participant, a device for sharing content, the configured Presenter Microphone if applicable, and access to the Advanced Settings PIN for manual adjustments. The technician can complete earlier checks while waiting for the participant.

Guide the technician through readiness, Presenter Track setup, the required room sequence, applicable Presenter Reinforcement checks, the all-rooms call, final Split and restoration, and a validation summary. Show instructions, expected behavior, automated observations, required confirmations, troubleshooting, and section progress at each step. Allow completed checks to be revisited independently.

## Access and recovery

Change the [Deployment handoff](../installer-site/src/workflow.js#L889) to retain the information needed for validation. In both workflows, keep the reviewed Room Architecture, Codec roles and identities, peripheral inventory, nonsecret Configuration Options, Deployment results, and warnings. Clear the Catalyst credentials and Advanced Settings PIN after successful Deployment.

| Workflow | Access during Post Deployment | If access is lost |
| --- | --- | --- |
| Cloud | Retain Webex authorization within its existing expiry. Clear Codec credentials. | Pause checks and offer Webex Sign-In in place. Keep every installer request on Webex. |
| Local | Keep Codec credentials in memory only for direct Codec sessions. | Pause checks and reconnect through Local Sign-In. |

Release remaining access when the technician finishes, signs out, or starts over. Preserve completed checks during interruptions. After a refresh or tab closure, recover the installation context and completed checks without storing credentials, tokens, or PINs in the recovery record. Require authentication and fresh device verification before resuming.

On reconnection, match each Codec to the original role and serial number and read current room conditions before resuming the interrupted check. Stop on an identity mismatch. For example, if access expires while only Node 1 is combined, inspect all three Codecs before continuing. Do not repeat Combine or redeploy on reconnect. See the [recovery decision](adr/0005-resume-validation-without-redeployment.md).

### Save and resume

Save the necessary installation context and evidence in the same browser after every completed check. Offer Save and Exit during Post Deployment and Resume Validation on Home. Keep the recovery record separate from authentication.

| Event | Recovery record |
| --- | --- |
| Refresh, tab closure, authentication expiry, Save and Exit, or sign out | Retain progress. Require authentication and fresh verification to resume. |
| Start over | Delete after confirmation. |
| Finish | Delete after offering the report. |
| Seven days of inactivity | Expire the record. |

## Peripheral Validation before Deployment

Establish migration expectations for each workspace during Peripheral Validation. Use reliable attachment evidence where available and ask the technician to confirm wiring otherwise. Replace the [single optional scheduler acknowledgment](../installer-site/src/workflow.js#L93) with a selection for each workspace. Record no scheduler, a switch-connected scheduler on a movable port, a directly connected scheduler, a LAN-paired scheduler, or a standalone Teams scheduler as applicable.

Use the reviewed identities and roles in the [generated configuration](../installer-site/src/plan.js#L11) and in Post Deployment. Include only Booking Navigators intended to migrate in the Node migration settings. Resolve ambiguous choices instead of silently taking the first Controller or scheduler found.

Record the installed audio outputs for each workspace. Include Quad Camera speakers, Cisco Ceiling Speaker Pro, third-party analog or USB audio systems, and supported combinations. Use the reviewed speaker layout to identify where the technician should hear audio during testing.

Record whether each workspace has a Confidence Monitor where the room design supports one. Keep the existing Single Display or Dual Display selection for the main displays. No sharing-method selection or per-method checklist is required.

## Post Deployment Readiness

Run an automated check before functional testing. Carry forward Deployment warnings for review. Verify which readings Webex exposes on the selected release before making individual automated checks mandatory.

| Scope | Expected observation |
| --- | --- |
| Each Codec | Reachable and matched to the deployed serial number. Macro runtime running with the correct Blueprint runtime active for its role. |
| All workspaces | Split, with no active calls or content sharing. Connected peripherals match the reviewed Split inventory for each Codec. |
| Primary Workspace | Room Controls available. Identify Presenter Track configuration status for the setup step. |

Capture a fresh Split Inventory on every Codec and compare it with the reviewed installation. Record Codec role and serial number, peripheral name, model, serial number, ID, role, original Codec assignment, expected migration behavior, and connection status. Resolve missing or duplicate identities for migrating devices before testing. Distinguish an unavailable inventory from a confirmed absence.

## Evidence and progress

| Check classification | Completion rule |
| --- | --- |
| Required Automated Check | Require a passing device reading. Missing evidence leaves the check incomplete. |
| Confirmable Check | Prefer device evidence. Accept documented technician confirmation only when the reading is unavailable and this substitution is explicitly allowed. |
| Technician Confirmation | Require the technician to record the observed result, including remote feedback where specified. |
| Advisory Check | Record a warning for review without blocking completion. |

Investigate contradictory readings. Technician confirmation cannot override them. Record the expected and observed results, affected Codec or workspace, timestamp, verification method, outcome, and technician notes for each check. Exclude credentials, tokens, and PINs from records and reports.

After the technician initiates a transition, automatically monitor every Codec and display progress as peripherals migrate. Advance once the required readings agree and the technician confirms the physical results. Verify that devices return to their original workspaces after every Split. The [Primary's Split completion message](../macros/DWS_Core.js#L2302) uses a timer and cannot establish peripheral recovery.

### Check outcomes

| Status | Meaning |
| --- | --- |
| Not Started | The check has not begun. |
| In Progress | Waiting for an observation or action. |
| Passed | All required evidence has been collected and agrees with the expected result. |
| Failed | An observation contradicts the expected result. |
| Action Required | The technician must intervene. |
| Unavailable | The required evidence could not be obtained. |
| Warning | An advisory issue was identified. |
| Not Applicable | The reviewed installation design excludes this check. |

Continue independent checks while blocking those that depend on an unresolved result. For example, a display failure permits audio testing, while missing Presenter Track blocks presenter-dependent checks. Pause checks that require an unreachable Codec. Inconsistent Workspace State blocks normal transitions until resolved. Only the reviewed design can determine that a check is Not Applicable.

For each unresolved check, identify the workspace and affected equipment, compare expected and observed results, and give targeted corrective steps and relevant references such as the wiring diagram. Check Again reads fresh evidence for the affected check without redeploying or repeating a room transition.

## Presenter Track configuration

Complete this step in Split Operation after Post Deployment Readiness and before the first Combine. Require Presenter Track on the Primary Codec even when Automation Disabled is the default or the Dedicated Presenter Microphone selection is None. Users can enable automation during a call and the Rooms and Presenter fixed view uses the Presenter Camera. Offer optional guidance for Nodes that use tracking independently in Split Operation.

1. Show the detected camera, assigned video input, camera control, Presenter Track availability, and configuration status for the applicable Codec. Identify unavailable readings separately from missing hardware or configuration. Verify which readings each workflow and release can supply.
2. For a valid existing setup, proceed directly to the walk test. For missing or unsupported equipment, show troubleshooting and offer a recheck. For an unconfigured camera, tailor the instructions to its model and Software Experience.
3. Guide Room Vision PTZ setup on the Room Navigator where supported. For PTZ 4K, follow the applicable [Cisco PresenterTrack setup procedure](https://help.webex.com/en-us/article/9ur0g6/Set-Up-PresenterTrack-for-Room-Devices). Identify any on-site technician steps separately. The Cloud installer uses Webex only and never requires a direct connection to a Codec.
4. Recheck the configuration after changes. Have the technician confirm the default framing, enter the trigger zone, confirm detection and framing, walk across the presentation area, and leave it. Confirm that tracking stops and that audience movement does not trigger it. Observe presenter detection automatically where available and record visual confirmation for the Presenter Track Walk Test.

### Primary runtime change

The [current Primary startup check](../macros/DWS_Core.js#L138) only loads the camera connector and subscribes to presenter detection when Presenter Track is already available. Plan a [dynamic refresh in the Primary runtime](adr/0006-refresh-presenter-track-in-the-primary-runtime.md). No restart, reboot, or redeployment should be needed for Presenter Track changes.

Read the initial state and keep availability, connector selection, and detection current after setup or reassignment. Avoid duplicate event subscriptions. Clear stale presenter information if the camera becomes unavailable. Verify the available RoomOS signals on target devices and check that the deployed release contains the change. Test late setup, loss and restoration, reassignment, and repeated changes without restarting. A passing startup check alone cannot establish that the runtime picked up the change.

## Required room sequence

Start with every workspace in Split Operation. Validate each row in order for the selected Room Architecture. Return to Split and confirm independent operation in every workspace after each row. The last return to Split is the final check.

| Room Architecture | Selection on the Primary | Primary Workspace State | Node 1 | Node 2 | Physical check |
| --- | --- | --- | --- | --- | --- |
| Two-Way | Node 1 | Combined Node1 | Combined | Absent | Test both workspaces together in a call. |
| Three-Way | Node 1 only | Combined Node1 | Combined | Split | Check routing between the Primary and Node 1. Confirm Node 2 remains independent. |
| Three-Way | Node 2 only | Combined Node2 | Split | Combined | Check routing between the Primary and Node 2. Confirm Node 1 remains independent. |
| Three-Way | Both Nodes | Combined All | Combined | Combined | Test all three workspaces together in a call. |

Use the [existing room scenarios](../installer-site/src/deployment-evidence.js#L48) for the expected Codec states. A Two-Way installation reaches its all-rooms test in Combined Node1.

## Combine and Split validation

Check that the participating rooms are available before each transition. As the technician uses Room Controls, monitor Workspace State and show live results grouped by original workspace. For each device, show identity, expected Codec, observed Codec, role, and status. Keep the Primary's original peripherals on the Primary throughout.

| Selected Node peripheral | Cisco Rooms Experience during Combine | Microsoft Teams Rooms Experience during Combine |
| --- | --- | --- |
| Cisco Pro Series Audience Microphone | Move to Primary | Move to Primary |
| Controller Room Navigator | Move to Primary and control the combined workspace | Stay on the Node and show the combined-room experience with independent operation blocked |
| Booking Navigator on a movable switch port | Move to Primary in the scheduling role | Not applicable |
| Directly connected or LAN-paired Booking Navigator | Stay with original Codec | Not applicable |
| Standalone Teams scheduler | Not applicable | Remain independent |
| Quad Camera or Presenter Camera | Stay with original Codec | Stay with original Codec |
| Ceiling Speaker Pro | Follow reviewed wiring | Follow reviewed wiring |

Confirm that each migrating device has left its original Codec and appears on the intended Codec with the correct identity and role. Require technician confirmation that each Controller and Booking Navigator is usable in its expected role. Reverse the checks after each Split and compare all workspaces to the Split Inventory. Verify independent controls and scheduling again.

For each Three-Way test with one selected Node, verify the unselected Node remains in Split with its original peripherals. Have the technician confirm independent controls, normal displays and audio, no combined-room notification, and no contribution of audio or video to the combined workspace.

Check Room Controls on the Primary Room Navigator, including the available Combine or Split action, the current Workspace State, and Node aliases wherever shown. Check the combined-room banner in Cisco Rooms when enabled and applicable. Microsoft Teams Rooms does not require this banner.

For partial Three-Way combinations, use available source and routing readings and on-site visual checks. Identify any fixed views that cannot be observed outside a call. Reserve remote verification of those partial views for development hardware testing. The installation still requires only the all-rooms call.

Post Deployment excludes VLAN validation. Keep the earlier Switch Validation step and the Primary's responsibility for switching during Combine and Split unchanged.

### Audio restoration after every Split

Reuse the Split Inventory comparison to confirm that microphones have returned to their original workspaces. Check available routing and delay readings for independent speaker operation, removal of combined-room audio paths, and a return to the Split value for Primary Output Delay. Have the technician confirm that each workspace plays its own audio without leakage into another workspace. Record the result for each Split, including the intermediate Three-Way transitions. No additional test call is required.

### Video restoration after every Split

Verify that each workspace uses its own camera and displays, including any Confidence Monitor. Confirm combined routing, temporary controls, and combined-room banners have cleared. Present locally from each Node to confirm that independent presentation is available again. Check that no other workspace displays its camera or content. Use the existing restoration checks without another call.

### Monitoring and recovery

Start with five-second checks, extending to ten-second checks during longer transitions. Warn at 180 seconds. At 300 seconds, stop automatic monitoring and leave outstanding checks pending. Show which devices or roles are missing or incorrect. Offer Check Again, Troubleshoot, and Return to Split guidance. Never repeat Combine or Split automatically. Validate these initial timing values on hardware.

If Split fails, open a recovery view showing expected and observed state for every Codec, outstanding peripheral restoration, and corrective actions. Guide the technician through recovery from the Primary Room Navigator. Recheck all affected workspaces before resuming. The installer never forces a Node state, restarts a Codec, or redeploys macros during recovery.

### Primary and Node runtime changes

Plan changes to the [Primary](../macros/DWS_Core.js#L1273) and [Node](../macros/DWS_Node.js#L283) runtimes to track expected identities, detect missing devices and disconnections, and verify Navigator pairing and restoration. The Primary owns completion reporting. Each Node verifies its local results. Replace count-only Combine and timer-only Split success with observed completion, report specific failures, and prevent duplicate subscriptions over repeated transitions. The installer independently checks the resulting state.

Check for calls and active sharing before room transitions. Distinguish busy Codecs from unreachable ones. Bound [communication retries](../macros/DWS_Core.js#L2335), prevent obsolete commands from taking effect after a new transition begins, and propagate failures so that a failed prerequisite cannot produce a successful transition result.

### Camera mode changes in the Primary runtime

Build both fixed compositions from the current Workspace State in the [Cisco Rooms](../macros/DWS_Core.js#L550) and [Microsoft Teams Rooms](../macros/DWS_Core.js#L888) controls. The existing handlers choose inputs by installed room count. Exclude unselected Nodes in every view, including fallback compositions.

| Workspace State | Audience Cameras in All Rooms Equal | Rooms and Presenter |
| --- | --- | --- |
| Combined Node1 in Two-Way or Three-Way | Primary and Node 1 | Both audience views plus the Primary Presenter Camera |
| Combined Node2 in Three-Way | Primary and Node 2 | Both audience views plus the Primary Presenter Camera |
| Combined All in Three-Way | Primary, Node 1, and Node 2 | All three audience views plus the Primary Presenter Camera |

Apply the configured Automation Mode default at the start of every combined call. Limit overrides to that call. At call end, clear the composition, restore the Primary Audience Camera, stop active Presenter Track operation, reset temporary camera selection and switching timers, and restore the configured default. Keep both user interfaces synchronized with the actual camera mode. Test successive calls with each default on hardware during development.

## Presenter Reinforcement before the call

When Presenter Reinforcement is configured, test it on site without an active call. Have the presenter speak into the assigned microphone. Confirm that the intended speakers reproduce the voice clearly throughout the intended area, with no feedback, distortion, excessive delay, or playback in unintended workspaces. Record what the technician hears. A saved setting alone cannot confirm reinforcement.

## Required test call

With all workspaces combined, the technician manually establishes one test call from the Primary Workspace. Detect an active call where supported and ask the technician to confirm the intended participant has joined. The installer does not dial, create meetings, or collect meeting credentials.

Confirm the remote participant can hear people speaking from each workspace and that participants in every workspace can hear the remote participant. Exercise camera automation and fixed camera views, check the installed displays, and verify content sharing. End sharing and the call before the final Split.

Check the camera and microphone controls in Call Controls for Cisco Rooms and in the Room Controls panel for Microsoft Teams Rooms. Verify that the controls reflect the active settings.

If the participant disconnects or the call drops, pause affected checks and preserve valid results. Verify that all workspaces remain correctly combined. Have the technician establish a replacement call and confirm the participant. Recheck the in-call controls and configured camera default, then repeat only interrupted checks and checks whose evidence the interruption invalidated.

### Room audio coverage

Record one coverage result per workspace during the all-rooms call. Test the Primary and Node 1 in Two-Way and include Node 2 in Three-Way. Have one person at a time speak at normal volume from a representative seating position. Confirm clear speech at the far end, the expected workspace camera response with automation enabled, and no false switch to an adjacent workspace. Verify return audio through the reviewed speaker layout. When Presenter Reinforcement is configured, also confirm clean presenter audio at the far end.

Keep individual microphone identity checks for migration and restoration. Do not require a speech test per microphone, display live microphone meters, or guide trigger threshold calibration.

During the same speaking test, allow time for switching and have the remote participant identify the Audience Camera shown for each workspace. Record separate audio and camera results for each room.

### Primary Output Delay

Have the remote participant speak while the technician listens across the combined workspaces for timing differences. Record the original delay in milliseconds. If adjustment is needed, use Advanced Room Settings on the Primary Room Navigator, apply the change, and listen again. Record the final value and technician confirmation. The installer guides and records the test without writing calibration settings. Verify that the combined delay is removed [after every Split](#audio-restoration-after-every-split).

### In-call microphone controls

Use the Room Navigator controls and ask the remote participant to confirm each result. Check that camera automation responds to the enabled microphone groups and that disabled groups no longer trigger camera changes.

| Audience Microphones | Presenter Microphone | Expected audio at the far end |
| --- | --- | --- |
| On | On | Both sources |
| Off | On | Presenter only |
| On | Off | Audience only |
| Off | Off | Neither source |
| Restored to On | Restored to On | Both sources return |

If no dedicated Presenter Microphone is configured, test Audience Microphones on, off, and back on. Omit the presenter controls.

### Presenter Track in the combined call

Confirm the selected default before changing camera modes. Have the remote participant confirm the transmitted views. Run the same tests after late Presenter Track setup to demonstrate that the running Primary macro recognized the configuration.

| Action | Expected result |
| --- | --- |
| Enable automation, enter the trigger zone, and speak into the assigned Presenter Microphone. | The Presenter Camera is selected. |
| Have an audience member speak while the presenter view is active. | The composition shows the presenter and the correct audience view. |
| Leave the presentation area and have an audience member speak. | Audience camera selection resumes as applicable. |
| Select All Rooms Equal. | Each participating Audience Camera appears once in an equal layout. |
| Select Rooms and Presenter. | The same audience views appear with the Primary Presenter Camera. |
| Disable automation, select a camera manually, then re-enable automation. | Manual selection works while disabled and automatic selection resumes when enabled. |

In each fixed view, have someone in another workspace speak. Verify the composition holds without blank or unexpected tiles. Re-enable automation and confirm switching resumes. With no dedicated Presenter Microphone, omit only expectations that depend on its activity. Retain the walk test, applicable audience switching, fixed views, and camera mode checks. See [presenter and audience triggers](../macros/DWS_Core.js#L3078).

### Displays and content sharing

Check every installed display before, during, and after sharing. Use the actual Primary layout for the selected Software Experience. Confirm screen order, correct participant and content placement, stable video, and no unintended cropping or distortion. Compare each participating Node with the [corresponding Primary output](../macros/DWS_Node.js#L375).

| Node display configuration | Main displays | Confidence Monitor if installed |
| --- | --- | --- |
| Single Display | Primary display 1 | Primary display 1 |
| Dual Display | Primary displays 1 and 2 in order | Primary display 2 |

1. Share from the Primary. Confirm that the remote participant and all participating workspaces receive the intended content. Verify content audio where supported by the source and installed design.
2. Connect a presentation source to a participating Node. Verify it does not replace distributed video, interrupt the meeting or presentation, or transmit local content unintentionally.
3. Stop sharing and confirm the meeting layout returns. Have the remote participant share and verify distribution to every participating workspace.
4. Stop and resume sharing to verify recovery. End sharing and the call, confirm the Primary camera and Room Controls return, then proceed to the final Split.

## Validation Summary

Make the Validation Summary the final section of Post Deployment within the existing navigation. Reserve Installation Verified for a successful final Split with every required check passed. Otherwise show Validation Incomplete. Display the last observed Workspace State for every Codec and the counts of passed, failed, outstanding, and advisory checks. Group results by section. Let the technician expand individual checks and return directly to unresolved work.

Use the current result for each check in both the summary and the report. A successful recheck replaces the earlier failure. Omit resolved failures and retry history. Keep distinct required scenarios separate, including each return to Split.

## Post Deployment Validation Report

Keep the existing [Installation Summary](../installer-site/src/workflow.js#L2439) and its PDF available before Deployment. Use the [existing PDF generation approach](../installer-site/src/installation-summary-pdf.js#L106) to create a separate, standalone report locally in the browser. Offer Open as PDF for both outcomes. Identify incomplete installations clearly and include outstanding corrective actions.

### Report preparation

Capture the installation date and time automatically. Offer optional fields for customer or organization, site or building, installation partner, technician name, and project or reference number. Reuse the reviewed Node aliases. Do not request a Divisible Workspace name or Primary Workspace name.

### Report contents

| Section | Include |
| --- | --- |
| Installation overview | Overall outcome, installation date and time, supplied identification fields, installer version |
| Room Architecture | Workflow, topology, Software Experience, main displays, Confidence Monitors, wiring reference |
| Equipment inventory | Codec models, serial numbers and RoomOS versions, peripheral models, roles and serial numbers, Catalyst model, serial number and IOS XE version |
| Configuration | Reviewed nonsecret selections, Node aliases, final adjustments including Primary Output Delay |
| Deployment | Macro installation and startup results, installed macro versions or the actual deployed source revision where available |
| Functional validation | Current results for every applicable section, grouped by workspace |
| Workspace transitions | Each required Combine and Split scenario, migration, isolation and restoration results |
| Outstanding issues | Current failures, warnings, missing evidence, troubleshooting and corrective actions |
| Final Workspace State | Last observed state for each Codec and evidence of independent operation |
| Handoff | Optional technician acknowledgment, notes, recommendations and supporting resources |

For each check, include concise expected and observed results, the affected Codec or workspace, outcome, verification method, timestamp, and applicable notes. Omit raw API responses and macro logs. The [runtime download](../installer-site/src/macro-source.js) currently uses a moving branch. Report a revision only when it identifies the deployed files.

### Customer-facing information

Include room names and aliases already available, equipment models and serial numbers, software versions and validation results by default. Add hostnames and IP addresses only when the technician selects **Include network details**. Always exclude administrator usernames, passwords, PINs, authentication tokens, meeting information and participant identities. Apply these rules to every report section, including notes and observation details.

### Handoff and completion

Offer an optional technician acknowledgment with name, completion date, installation notes, outstanding recommendations and confirmation of independent operation. Reuse the technician name when supplied. No electronic signature or mandatory customer acceptance is required. An acknowledgment cannot override a missing or failed check.

Make [Resources](../installer-site/index.html#L332) available from the summary. Link to the End User Guide, applicable wiring diagram, Divisible Workspace Blueprint repository, Webex community, and license in the PDF. Preserve the existing custom-code and support disclaimers.

| Available for both outcomes | Installation Verified only | Validation Incomplete only |
| --- | --- | --- |
| Open as PDF, validation details, Resources | Finish Installation | Return to unresolved checks, Save and Exit |

Before finishing, offer the report and allow the technician to decline explicitly. If PDF generation fails, preserve progress and allow another attempt. After the technician confirms Finish Installation, close Codec connections, clear installer Webex authorization, credentials, temporary data and the saved recovery record for this installation. Leave the deployed configuration intact. Return to Home with confirmation of successful completion.

## Implementation and acceptance

Use the [validation matrix](post-deployment/validation-matrix.md) for applicability and evidence, the [runtime specification](post-deployment/runtime.md) for Primary and Node behavior, and the [test plan](post-deployment/test-plan.md) for simulator and hardware coverage. The [delivery plan](post-deployment/delivery.md) maps the nine rounds of decisions to the implementation phases.
