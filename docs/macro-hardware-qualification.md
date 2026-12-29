# Divisible Workspace Blueprint hardware qualification

**Phase 15 is pending.** This is a blank lab record. No physical observations have been recorded. The [remediation plan](macro-remediation-plan.md) tracks the separate simulation results.

## Run record

Use one copy per installation and software build. Use an authorized isolated lab, with an independent management path and a technician able to recover the original switch configuration and room settings. Start in Split with all rooms idle. Do not record credentials, raw HTTP bodies or meeting content.

| Field | Observation |
|---|---|
| Date, operator and revision installed on all codecs | Pending |
| Primary and Node models, RoomOS builds and Primary EQ AV Integrator status | Pending |
| Registration, software experience, deployment method | Pending |
| Catalyst model, IOS XE build, port map and baseline access VLANs | Pending |
| Displays, confidence outputs, audience and presenter cameras | Pending |
| Installed microphones, reinforcement, speaker outputs and configured delay | Pending |
| Controller and Scheduler identities, roles and home codecs | Pending |
| Node volume, standby, halfwake, presentation inputs and RoomOS ultrasound limit | Pending |
| Far-end observer and sanitized evidence reference | Pending |

Use Two-Way and Three-Way installations with Codec Pro, Codec Pro G2 or Codec EQ, RoomOS 27.1.1 or later and a link-local Catalyst 9K on IOS XE 17.15 or later. Cover cloud and premise registration, single and dual displays, and each applicable controller experience. Use the local revision under test throughout. The guide's download from main may install different code.

## Membership and media

Use distinct live images and identifiable test speech in each room. Run the appropriate rows through Combine, a call, hangup and Split. Record the actual local and far-end sources, microphone audibility, excluded room behavior and final state for every row.

| Installation | Combined operation | Audience inputs | Independent Node | Observations and result |
|---|---|---|---|---|
| Two-Way | Node 1 | 1, 2 | None | Pending |
| Three-Way | Node 1 | 1, 2 | Node 2 | Pending |
| Three-Way | Node 2 | 1, 3 | Node 1 | Pending |
| Three-Way | All | 1, 2, 3 | None | Pending |

- [ ] Check both control paths, manual selection, All Rooms Equal, Rooms and Presenter, and presenter unavailable fallback. Verify native manual selection cannot leave an independent camera selected. Inspect the far end for transient exposure.
- [ ] Test Presenter Track loss and return, the 3.2-second camera hold and six-second audience hold. Reject a camera command and check actual source, automation and controls. Verify fixed views resist voice events.
- [ ] For USB, analog and Ethernet presenter inputs, exercise all four audience and presenter toggle combinations. Include no presenter. Confirm actual routing, meter activity, local reinforcement and far-end audio. Restart the macro in each disabled state and verify the next call restores defaults.
- [ ] Disconnect and reconnect a monitored microphone. Interrupt a meter start, then provide a valid profile during that call. Verify monitoring resumes and hangup stops all meters. Test a lost connector acknowledgement, partial rollback and unavailable input readback.
- [ ] Check input 416 to output 2 with reinforcement On and Off in both states. Confirm the installed −20 dB default and persisted changes across restart. Use safe lab output levels. Compare each output delay to the saved setting when Combined and zero after Split.
- [ ] Disconnect the active speaker while a second microphone in the same zone is quiet. Check for stale High activity, delayed camera selection and meter recovery on the same input. Delay stream status through the retry window and reconnect during inventory reads.
- [ ] Start a call with the Ethernet presenter absent, both before and after its input is known. Check audience monitoring and mute on return. Repeat with partial input ownership and verify unconfirmed groups stay out of the controls and meters.
- [ ] Delay or ignore Direct mode, gain, connection and disconnection changes between 416 and output 2. Confirm the actual route and gain before accepting success. Verify an unchanged save retries a failed update.
- [ ] Disconnect the Ethernet presenter during tracking and during a threshold or audience control change. Confirm the delayed callback cannot switch video, verified audience meters remain active and a transient input read failure recovers without changing mute.
- [ ] Reject meter Stop and Start on separate reconnects. Check the retry limit, a later return on the same input and cancellation at hangup. Verify actual audio and camera behavior at the far end.

## Transitions and recovery

Record actual timestamps, port VLANs, operation checkpoint, Node receipts, peripheral destinations, roles, panel requirements and final Primary state. Stop on an unexpected change. Preserve evidence and use the [recovery decisions](macro-remediation-plan.md#recovery-decisions) before authorizing further writes.

- [ ] Time Combine from button release to the confirmation on the initiating Room Navigator. Repeat with a slow or unreachable selected Node. Verify the confirmation appears before readiness progress, No cancels without Node traffic, and Yes checks availability before Prepare.
- [ ] Time Split from button release to confirmation on the initiating Room Navigator with a slow or unreachable participating Node. Verify Yes starts readiness checks and progress together, No skips readiness checks, and a busy or unreachable participant blocks Prepare.
- [ ] Introduce calls and local sharing on each participant before confirmation and before a switch retry. No PATCH is permitted while a participant is busy or unreadable.
- [ ] Start activity during PATCH and confirm no Apply is sent. Separately start activity on one Node after delivery. Verify the Busy receipt, the other Node's actual state and the read-only Check Again path. Record the required administrator recovery.
- [ ] Lose a PATCH response with original, target and partial VLAN results. Retry only after all original VLANs and idle rooms are confirmed. Leave ambiguous outcomes locked. Verify no independent ports move.
- [ ] Restart the Primary macro and reboot the codec separately at Switch, Nodes and Primary checkpoints. Confirm automatic clearance for verified original conditions, Continue only for proven unsent Apply, and automatic Primary completion after exact receipts and idle checks. Never replay uncertain Node work.
- [ ] Lose a receipt or change VLAN, role, delay or HDMI ownership during the wait. Check Again must be read-only. Verify no completion until current evidence agrees, including after Continue.
- [ ] Delay a migrating microphone or Navigator past three minutes. Combine stays locked. Split pauses for Check Again. Restore the Controller and confirm Minimum1 immediately after verification. Include wrong roles, duplicate identities and late Schedulers.
- [ ] Remove only the stationary presenter during Split. Confirm completion with a warning when remaining paths are verified. Repeat with unconfirmed Primary audience routing and verify the lock remains.
- [ ] Verify Node matrix outputs, standby, presentation, volume, ultrasound, Controller and Scheduler restoration against the baseline after normal and interrupted operations. Invalid saved settings must block overrides.
- [ ] During paused Split and restart with a Busy receipt, select a Node source or composition. Verify only input 1 and the verified Primary presenter remain available. Reject camera correction before PATCH and Continue. Check Again must issue no routing changes.
- [ ] Change the source during the last microphone or camera read. Verify the Primary withholds completion even if it corrects the source before the read finishes.
- [ ] Start a call or share during Apply and during the Primary checkpoint. Withhold activity status. Verify Primary routing waits for idle evidence from every participant.
- [ ] Make the Node busy after it saves the Combine snapshot and before overrides. Reboot and verify the Busy receipt survives without restoring obsolete settings. Separately restart during interrupted configuration and verify automatic restoration only after confirmed idle.
- [ ] Reject source correction during PATCH backoff and before Apply. Verify no further delivery. Change source during state save and panel reveal. Delay readback until the lock clears and verify Split and both partial combinations exclude independent cameras.
- [ ] Begin sharing or a Node call during final peripheral inventory. Check that persistence waits for verified idle and Continue does not replay Apply.
- [ ] Change volume, standby, halfwake, presentation and ultrasound between Prepare and Apply. Compare restored values on Split. Restart separately after capture and after authorization. Reject the Busy save, record the last durable checkpoint and verify the receipt after restart. Include a Three-Way operation with the other Node already applied.

## Controls, calls and installer validation

- [ ] Inspect actual Extensions List panel nesting and locations, widget values and Navigator icon rendering. Reject panel saves and delay readback. Confirm the saved workspace never claims an unverified completion.
- [ ] Test matching controller IDs, consistently absent IDs, mixed IDs, wrong PIN, panel close, save and five minutes of inactivity. Confirm failed live settings apply on a subsequent unchanged save and installer fields survive.
- [ ] Test multiple Remote Access sessions, transient status loss, consecutive calls, delayed controls after hangup and an active-call macro restart. Check local and far-end behavior independently.
- [ ] Use Webex cloud APIs for Cloud Workflow validation. Delay result publication through cancellation and expiry, interrupt the response after a Catalyst save and verify exactly one save POST. Check removal of the temporary helper and result.
- [ ] Start a partial combination with an independent source already selected. Repeat at macro startup and call entry. Verify source changes during migration block unverified completion.
- [ ] Hang up during a microphone inventory read and during startup. Deliver old panel and widget events in the following call. Check current control IDs, cleanup, both microphone labels and far-end audio.
- [ ] Disconnect a configured microphone during a profile change. Verify no obsolete camera triggers, then return it on its installed connector and check the active meters.
- [ ] Confirm hidden Room Controls support widget readback on the target build. Reject the final state save and verify Check Again. Separately interrupt panel reveal after a successful save.
- [ ] Through Webex, interrupt macro inventory after a late receipt and reject temporary record removal. Verify cleanup and the number of Catalyst save requests.
- [ ] Delay panel feedback across hangup and a new call. Check the current panel and widget IDs. Rapidly adjust Advanced Settings, close and reopen the panel, then release an earlier failed read. Verify the latest values and session remain intact.
- [ ] Through Webex, compare cancellation, expiry and unreadable helper inventory during a delayed receipt save. Verify the diagnostic, bounded cleanup attempts and a single Catalyst save POST.
- [ ] Delay a failed PIN, panel save or edit prompt across a fresh unlock. Confirm the new session can still save. Ignore an output delay write and verify an unchanged save repairs the actual output on each supported Primary model.
- [ ] Interrupt tracking delivery to one participating Node. Verify only that Node receives up to two retries, the Primary retains its view and no alert appears. Change mode or hang up during retry and verify stale commands stop. Separately reject SpeakerTrack selection or background activation on the Node after successful message delivery. Verify only the unfinished step retries locally and check actual tracking on all participating codecs.
- [ ] Return every room to Split, compare switch and codec state to the baseline, and verify each room can place an independent call.

## Sixth review qualification

- [ ] During partial Combine and Split, delay a camera read across the final state save. Select an independent input during that read and again during Room Controls reveal. Reject correction. Verify the Primary checkpoint, Check Again and absence of a success prompt. Record what the far end sees.
- [ ] Select an independent input through the native selector. Simulate an acknowledged correction with unchanged source status. Check bounded retries and a persistent alert. Inspect individual images in fixed compositions.
- [ ] Delay an initial Apply camera check. Start sharing or change the camera. Repeat with a call or busy Node during each HTTP 429 or 503 retry delay. Check both Node receipts and restart the Primary with one Node applied. Verify no replay.
- [ ] Deliver a tracking retry after a later selection, after EndCall and during the next call. Delay local SpeakerTrack activation across hangup and Split. Verify the final tracking mode and absence of retry alerts. Record behavior across separate Primary and Node restarts.
- [ ] Return the same Ethernet presenter before stream status is readable. Separately reject its meter start. Verify audience speech still selects the correct camera after retries finish. Reconnect the presenter again and verify both zones without changing mute.
- [ ] Delay a successful Advanced Settings widget write across panel close and a fresh PIN unlock. Compare displayed and saved values after both sessions settle.
- [ ] Interrupt Combine after authorization and before the final Node save. Change selected settings, leave others at their Combined values and restart during sharing. Verify selective recovery after idle and full restoration on an ordinary Split. Repeat with unreadable live settings.

## Seventh review qualification

- [ ] In Split and each partial combination, select an independent camera. Change mode and hang up during separate correction retries. Check the source and far-end video at the start of the next call.
- [ ] Reject a fixed composition or return input 1 instead. Check the Manual selection, warning, presenter behavior and actual far-end image.
- [ ] At startup and call entry, test successful input 1 recovery and three failed corrections. Record the far-end image and presentation separately. Verify that setup waits for a safe source and video mute stays under user control.
- [ ] Restart with a staged target and after a failed checkpoint repair, including failure during the final save. Compare the operation and receipts with both Nodes. Verify read-only Check Again and no repeated PATCH or Apply.
- [ ] Delay the last Node status response, start sharing on the Primary and withhold presentation events. Repeat during Apply retry. Check the saved checkpoint and whether any Apply was sent.
- [ ] Start calls and sharing during Node volume readback, standby readback and matrix restoration. Change a setting while busy. Verify remaining work resumes after idle and preserves the new value.
- [ ] Hang up during Primary startup with microphones enabled and disabled. Reject EndCall delivery on one Node and allow its retry. Start another call during backoff and verify tracking on both Nodes.
- [ ] Save immediately after a settings edit. Delay or reject the widget update, close the panel and expire the session in separate runs. Compare the displayed values with the generated configuration. Verify Apply diagnostics contain only sanitized details.

## Eighth review qualification

- [ ] In Split and both partial combinations, select an independent camera. Start a call with unreadable Remote Access status and repeat with an active session. Check isolation and the absence of call automation. Observe the far end separately.
- [ ] Return input 1 during delayed verification and during its warning. Verify setup resumes once without changing video mute. Start Split during camera correction, then cancel or let confirmation expire.
- [ ] Lose the correction acknowledgement or the first source read in each fixed view. Check the selected input, Manual warning and actual Presenter Track behavior. Reject Presenter Track Off and verify the warning.
- [ ] Fail both Room Controls writes in Combine and Split. Verify that the checkpoint survives restart and that Retry Controls stays locked while the room is busy or evidence is missing. Check for duplicate delivery and verify the restored panel on the Navigator.
- [ ] Interrupt a Node volume or standby read with a call or sharing and reject the read. Change the live value before returning to idle. Confirm it survives recovery. Reject an idle read separately.
- [ ] Reject EndCall on one Node. Open Split confirmation during backoff, then cancel, time out or complete Split. Start a second call while Remote Access status is delayed. Verify retries stop on that event and check tracking on both Nodes.

## Ninth review qualification

- [ ] Select the independent camera during Remote Access, microphone monitoring and panel setup. Verify fallback to input 1, the actual far-end image, unchanged video mute and one setup per call. Repeat with the user already muted.
- [ ] Delay or reject the final input 1 read and issue an input 1 event while it is outstanding. Change camera mode and hang up in separate runs. Check for stale controls and tracking.
- [ ] Lose presenter discovery during a fixed-view correction. Verify Presenter Track Off, then reject Off and confirm a warning and a fresh cleanup attempt.
- [ ] Start a call or share during reveal, prompt clearing and the final state save. Confirm a locked staged target. Dismiss Retry Controls, delay its response and reject a subsequent save. Verify a fresh retry restores controls without repeating audio, switch or Node setup.
- [ ] Reject each idle Node recovery read. Verify diagnostics identify the setting and omit values and raw device responses.

## Tenth review qualification

- [ ] Reject camera status reads after an independent input event. Check that the Primary requests input 1 and never changes outgoing video mute. Lose presenter discovery during a composition change and verify input 1, Manual and Presenter Track Off.
- [ ] Delay active call count during recovery and hang up. Verify the next workspace request is available. Choose a fixed view while in-call controls load. Reject an in-call panel save as the camera changes and verify recovery without repeating monitoring.
- [ ] Start sharing separately on each Node during staging, reveal and the final save. Withhold Node status in a separate run. Confirm that recovery retains the exact receipts and requires verified idle before completion. Record the extra time taken for status reads.
- [ ] Reject an old prompt after a fresh Retry Controls prompt appears. Then lose both recovery controls. Confirm that only the pending button returns automatically and that destination repair waits for fresh authorization.

## Eleventh review qualification

- [ ] Reject a panel save across repeated camera pauses. Confirm three attempts, a warning, working neighboring controls and continued voice switching. Verify no more installation attempts until the next call.
- [ ] Reject banner removal and Room Controls visibility separately. Check that the Primary retries only the failed action and preserves microphone monitoring and the latest camera choice. Hang up during a pause and check the next call for stale actions.
- [ ] Disconnect and rediscover the same presenter camera during selection, tracking, correction and rollback. Check the far end for input 1, verify Manual and Presenter Track Off and confirm outgoing video mute stays under user control.

## Twelfth review qualification

- [ ] Withhold readback after a successful button save. Check that only the unverified panel is removed, delayed events are ignored, remaining buttons work and the next call restores the panel.
- [ ] Queue Rooms and Presenter, disconnect and rediscover the same connector, then resume setup. Verify Manual on input 1. Repeat with a new choice after rediscovery and confirm the fresh composition survives delayed source reads.
- [ ] Move or disconnect a presenter during an active fixed view and during rollback. Check the outgoing image, Manual state, Presenter Track Off and warning without changing outgoing video mute. Repeat a stable connector notification without changing the active view.
- [ ] Reject discovery reads transiently and persistently, then test verified absence. Separately reject Primary tracking three times. Check for one warning, retained mode, working voice switching in Automation and silent Node delivery retries.

## Thirteenth review qualification

- [ ] Delay the first call panel readback and tap a visible control. Verify no queued action. Fail three readbacks and allow the next installation attempt to succeed. Separately fail all three installation attempts, allowing up to three readbacks per successful save. Confirm a verified neighboring button still works and the missing control returns on the next call.
- [ ] Repeat the same connector notification during discovery of an active Rooms and Presenter view. Check the unchanged composition at the far end. During a delayed independent source read choose a fresh view, then move the presenter. Check for input 1, Manual and Presenter Track Off.
- [ ] Interrupt setup discovery with an availability event. Test failed, delayed and verified replacement reads. Confirm at most three setup attempts, a warning on exhaustion and one monitoring start.
- [ ] Reject a fixed view rollback and verify the far end, Manual tracking and alert. Reject tracking separately and confirm an unconfirmed mode. Repeat during hangup and a newer selection. Check that outgoing video mute remains under user control.

## Fourteenth review qualification

- [ ] Record the value and type of the live presenter connector and main source on each codec family. Confirm that unreadable status never authorizes a presenter or verifies input 1. Check recovery on a later verified input 1 event.
- [ ] In a partial Three-Way combination, select an independent input again while input 1 fallback is waiting for a command, status read or tracking update. Verify the far end, Manual controls, one warning and unchanged outgoing mute. Repeat with a newer camera choice and hangup to check stale work.

## Fifteenth review qualification

- [ ] Check Split on both topologies and each partial Three-Way combination. Record the reported source and live readback during independent camera selection. Check the far end and controls after correction. Where fault injection is available, repeat with missing and array notifications, including during a new workspace request.
- [ ] Delay the Manual warning acknowledgement and repeat an independent source notification while input 1 remains active. Verify no repeated write, tracking command, Node delivery or warning. Then select the independent input again and verify one correction. Check for stale changes after a new choice or hangup.
- [ ] Withhold input 1 readback, then restore it during recovery. Verify a malformed event alone cannot finish recovery. Check Manual tracking, the far end and unchanged outgoing mute after scalar confirmation.

## Sixteenth review qualification

- [ ] Delay a live source read during unconfirmed Manual recovery, start a new recovery and release the old read. Verify the new recovery stays in control. Repeat with hangup and Split. Confirm the Primary verifies isolation before confirmation and does not replay switch or Node changes.
- [ ] In each partial Three-Way combination, test All Rooms Equal and Rooms and Presenter. Record the authorized connector list, command acknowledgement and live source. Where fault injection is available, trigger a malformed notification with Composed readback. Confirm exactly one reapplication and retention only with OK and a fresh Composed result.
- [ ] Test command rejection, absent acknowledgement, failed read and a second malformed notification during verification. Check input 1 at the far end, Manual, tracking, one warning and unchanged video mute. Repeat with presenter loss, a fresh camera choice and hangup.

## Seventeenth review qualification

- [ ] In each partial Three-Way combination, switch between All Rooms Equal and Rooms and Presenter during source updates. Confirm the latest choice on the controller and at the far end. Check that the independent room stays out of the composition.
- [ ] Check the normal transition back to Primary input 1 and Manual. Confirm the outgoing video mute setting remains under user control.

## Eighteenth review qualification

- [ ] Return a Controller after Split pauses. Record when the Node detects it, verifies the role and restores Minimum1. Where possible, omit the connection event to exercise the 30-second inventory check. Repeat with a late Controller event and the Scheduler still missing. Verify three-second checks for 45 seconds, then 30-second checks until the Scheduler returns. Verify Check Again only reads state and Continue completes without another PATCH or Apply.
- [ ] Tap each microphone control as soon as it appears during call setup. Confirm that unmute stays available, then unmute and verify the audio at the far end.
- [ ] Switch views during a status update. Compare the last selection, displayed mode and far-end feed after tracking settles.

## Nineteenth review qualification

- [ ] In a Combined RoomOS call, observe each microphone group during setup. Verify the first visible action works and the opposite action appears after routing changes. Confirm both changes at the far end.
- [ ] Restart the Primary macro in a call with each group muted in turn. Confirm only the correct action appears and no audio path is restored before unmute or hangup.
- [ ] Where fault injection is available, delay a microphone panel save and reject one visibility update. Confirm the other group and subsequent controls remain usable. Repeat through three failed attempts and check that the affected controls return on the next call.

## Twentieth review qualification

- [ ] Where possible, delay one microphone group's visibility update and mute the other group. Verify the audio change at the far end before releasing the delayed update. Check that the remaining in-call buttons load. Repeat with the groups reversed.
- [ ] Compare the first visible action with the current routing, including a tap during visibility readback. Confirm that button labels and far-end audio agree when setup finishes.
- [ ] Check the Primary log for a rejected panel update and an unconfirmed readback. Confirm the xAPI path, scoped panel ID and target location identify each failure without raw device responses.

## Twenty-first review qualification

- [ ] On the Primary, tap **Audience Mics: Enabled** as soon as it appears. Confirm that only **Audience Mics: Disabled** remains for that group. Verify at the far end that the audience goes silent and the presenter stays audible. Tap the Disabled button and verify both groups are audible again. Repeat with **Presenter Mics: Enabled** and **Presenter Mics: Disabled**, keeping the audience audible.
- [ ] Where fault injection is available, delay the first and then the third visibility check. Repeat with routing completed before the read returns and with routing still changing when the read fails. Check for duplicate actions and verify the next tap changes the audio.
- [ ] On the final setup attempt, disable and immediately re-enable a group while the original read is pending. Fail that read and its retries. Verify the Enabled button remains usable.
- [ ] Delay the inventory read after a tap. Toggle the other group and restore the first group before releasing the read. Verify both changes at the far end and confirm a late failure leaves the current labels intact.
- [ ] Hang up while a visibility check is pending. Start another call and release the old response. Confirm the new controls and far-end audio remain unchanged.

## Original plan follow-up qualification

Use the run record for Two-Way, both partial Three-Way combinations and Combined All. Keep one release on all codecs. Record timing and results separately for each participating Node. Leave unsupported fault injection cases pending.

- [ ] Restart the Primary macro and reboot the codec separately. Confirm that uptime below 100 seconds or a failed uptime read produces one delayed start after 60 seconds. Verify a later macro restart initializes immediately. Check that a failed startup alert leaves the controls responsive.
- [ ] During call entry, check absent, inactive and active Remote Access sessions. Inject a transient error and an unreadable session list. Verify automation starts only after a clear result and the Primary records persistent failure without session details.
- [ ] Fail the confirmation prompt for Combine and Split. Verify that the user can immediately request a new confirmation and a delayed response to the first one causes no switch or Node change.
- [ ] On the initiating Room Navigator, confirm Combine and Split separately. Verify Yes closes Room Controls and the native sidebar before the first readiness check and 0% update. Verify No leaves both open. Check PageClosed on the initiating Controller and delay the first close to exercise the retry.
- [ ] With SettingsMenu Visibility set to Auto, verify the Primary briefly hides the sidebar and restores access on all paired Controllers. Restart the Primary macro while hidden and verify it restores Auto and removes the recovery marker. Repeat with an intentionally hidden menu and confirm it stays hidden.
- [ ] Interrupt Check Again and Continue separately. Verify the incomplete change alert, reopen the prompt from Room Controls and confirm that only the new prompt works. Check the switch and Node records for duplicate PATCH or Apply commands.
- [ ] With the RoomOS banner enabled, verify “This workspace is operating in combined mode.” after Combine, restart, call end and preview end. Confirm Split clears it.
- [ ] Watch Combine and Split on the Controller and room display. Verify that readiness, network, display, audio and video, accessory and verification updates use the same progress window without a separate Dismiss alert. Tap the percentage and check that the operation continues once.
- [ ] After Split restores each participating Node display, verify “Splitting Rooms”, “Operation in Progress” and “Please wait while this process completes.” appear on the OSD without a percentage. Check that the notice stays off the Node Controller, survives Navigator pairing and Check Again, and clears after Primary completion. Verify independent workspaces remain unchanged.
- [ ] Delay Split beyond three minutes. Check that the Node stays awake, recovers from forced Halfwake and resumes its original idle behavior after completion. Repeat with automatic Halfwake disabled. Interrupt Primary communication and verify the notice and wake protection end three minutes after the last renewal.
- [ ] Delay an accessory for two minutes. Confirm the percentage stops at 90% with the current step visible. Only a verified result may show 100%. Confirm a paused Split offers Check Again after three minutes of restoration without a stale update covering it.
- [ ] Interrupt the Controller progress prompt while watching the room display. Verify that progress can still appear there. Check that failures to display or clear progress cannot bypass verification or block a verified change.
- [ ] During Combine, confirm that the Ready challenge matches the hidden control session on each selected Node. Suppress a session publication and inject duplicate or conflicting status XML. Verify no switch change occurs. Withhold valid peripheral and Touch Panel status during restoration and confirm completion waits for fresh evidence.
- [ ] Deliver Standby after a newer Awake and repeat a Halfwake message. Confirm the latest state persists on participating Nodes and the independent room is unchanged. Interrupt one session read and verify wake recovery. Confirm an ambiguous command response causes no duplicate POST.
- [ ] Combine with a sleeping Node. With the Primary awake, force standby on each participating Node and verify the displays wake. Interrupt Primary standby before it completes, then repeat through full standby and wake. Verify a missed wake recovers on the next 30-second check after connectivity returns. Repeat after a Combined restart and a cancelled Split. Verify independent standby returns after Split.
- [ ] Start Split with a standby command in progress. Verify the issued command finishes before local restoration and queued standby work is discarded. Cancel Split during an EndCall retry and check cleanup resumes only if no new call started.
- [ ] Hold standby and tracking messages across Split and a new Combine, then across a Combined Node restart. Confirm each old message is ignored and fresh commands work. Restart the Primary separately and verify it can wake a Combined Node without changing the Node's control session ID.
- [ ] Where the alternate WebView path is deployed, restart a Combined Node during local activity. Verify the view stays untouched until idle, appears once after recovery and clears on Split.

## Evidence and disposition

Add one row per case and topology. Record Pass, Fail, Blocked or Pending. Leave untested variants pending. Qualification requires observed results and a verified return to Split.

| Case and topology | Actual observation | Evidence | Result | Follow-up |
|---|---|---|---|---|
| All physical cases | No device run | — | Pending | Schedule isolated lab |
