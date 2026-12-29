# Divisible Workspace Blueprint — Macro Code Review

> **Historical review.** See the [macro remediation plan](macro-remediation-plan.md) for current priorities, implementation status and device checks. This review includes uncommitted files compared with `459bfa6`. Its line numbers, references to HEAD, test results and deployment assessment describe that working copy. File links open the current sources.

**Overall assessment — I would block deployment of the current working copy until the workspace transition, camera isolation, and audio lifecycle defects are resolved.**

The most consequential problem is that the Primary can report a successful workspace transition without establishing that the switch, Nodes, peripherals, and local configuration have reached the requested state.

I reviewed the current working files, including uncommitted changes, with `459bfa6` as the comparison point for identifying regressions.

| File | Lines | Responsibility |
|---|---:|---|
| [DWS_Core.js](../macros/DWS_Core.js) | 3,345 | Primary orchestration, user interface, networking, audio and video automation |
| [DWS_Node.js](../macros/DWS_Node.js) | 523 | Node configuration, matrix routing and peripheral management |
| [DWS_Audio.js](../macros/DWS_Audio.js) | 593 | SAM audio monitoring and activity detection |
| [DWS_Validation.js](../macros/DWS_Validation.js) | 101 | Temporary installation validation |
| [DWS_Images.js](../macros/DWS_Images.js) | 48 | Embedded interface assets |

DWS_Wizard and DWS_Setup were excluded entirely.

**No repository files were changed, staged, or committed.**

---

# 1. Critical and high-severity findings

## 1.1 Failed VLAN changes are treated as successful

**Severity — Critical · Reproduced**

[DWS_Core.js:2404–2492](../macros/DWS_Core.js)

`setVLANs()` awaits `submitRESTCONF()`, but `submitRESTCONF()` conceals failures from its caller.

Two separate defects exist.

- An HTTP response other than `204` logs an error and returns normally.
- A rejected request launches another request recursively without awaiting or returning it.

Consequently, `setVLANs()` returns `true` even when the VLAN change has failed.

The calling function then proceeds to change the workspace state, notify Nodes, persist the state, reconfigure audio and video, and display progress.

I reproduced both failure scenarios using a mocked xAPI.

| Simulated condition | Observed behavior |
|---|---|
| PATCH rejected, retry still pending | Primary persisted `Combined Node2` and notified Node 2 |
| PATCH returned HTTP 503 | Primary transitioned to `Split` and notified the Node |

The recursive retry has no limit, backoff, cancellation mechanism, or awareness of subsequent workspace operations.

An outstanding Combine retry could therefore move switch ports back into the Primary VLAN after a later Split.

**Recommendation:** Make RESTCONF operations return explicit results, propagate failures, bound retries, and invalidate outstanding operations when the requested workspace state changes. Verify the resulting port assignments before proceeding.

---

## 1.2 Cross-codec communication has no delivery guarantee

**Severity — Critical**

[DWS_Core.js:2335–2365](../macros/DWS_Core.js)\
[DWS_Core.js:3323–3331](../macros/DWS_Core.js)

`triggerMessage()` is declared `async`, but it neither awaits nor returns the HTTP POST promise.

As a result, this statement in `sendMessage()` provides no meaningful synchronization.

```javascript
await triggerMessage(codec, payload);
```

The Primary cannot determine whether a Node received a command, successfully executed it, or persisted its state.

Additional problems include:

- Every rejected request retries indefinitely at one-second intervals.
- All failures are described as HTTP session-limit errors.
- Communication failures have no terminal state.
- Retried messages have no expiration or operation identifier.
- HTTP success does not establish successful execution of the Node configuration.

A delayed `Combine`, `Standby`, or camera command can reach a Node after it has returned to independent operation.

**Recommendation:** Introduce acknowledged commands, bounded retries, operation identifiers and explicit rejection of obsolete commands. A Node should acknowledge completion only after applying its required configuration.

---

## 1.3 The Nodes checked for availability can differ from the Nodes combined

**Severity — High · Reproduced**

[DWS_Core.js:649–690](../macros/DWS_Core.js)\
[DWS_Core.js:1102–1258](../macros/DWS_Core.js)\
[DWS_Core.js:1485–1545](../macros/DWS_Core.js)

The selected Nodes are stored in mutable global variables. `checkActivity()` receives the original selection, while the confirmation handler reads the current values again.

I reproduced this sequence.

1. Select Node 1.
2. Request Combine.
3. Complete the availability check against Node 1.
4. Change the selection to Node 2.
5. Confirm Combine.

The Primary sent the Combine command to Node 2 without checking its availability.

There is also no final activity check after the confirmation prompt. A Node can enter a call while the confirmation remains open.

This creates a risk of disrupting an occupied independent workspace.

**Recommendation:** Capture an immutable selection when the operation begins, associate it with the confirmation, prevent overlapping transitions, and revalidate activity immediately before changing VLANs.

---

## 1.4 Fixed camera compositions include independent workspaces

**Severity — High · Reproduced at command level**

[DWS_Core.js:550–631](../macros/DWS_Core.js)\
[DWS_Core.js:888–960](../macros/DWS_Core.js)

The fixed camera handlers derive connector selection from `DWS.NWAY`, which describes the installed topology.

They ignore `DWS_CUR_STATE`, which describes the participating workspaces.

| Workspace State | Expected audience connectors | Requested connectors |
|---|---|---|
| Combined Node1, Two-Way | 1, 2 | 1, 2 |
| Combined Node1, Three-Way | 1, 2 | 1, 2, 3 |
| Combined Node2, Three-Way | 1, 3 | 1, 2, 3 |
| Combined All | 1, 2, 3 | 1, 2, 3 |

The same defect occurs in Rooms and Presenter compositions and their fallback paths.

I confirmed that `Combined Node2` requests `[1,2,3]` when selecting All Rooms Equal.

Depending on the physical signal available from the independent Node, this could produce an unwanted video tile or expose video from an independent workspace. Physical exposure requires device verification.

**Recommendation:** Derive every camera composition from the active workspace membership. Apply the same membership calculation to camera selection, audio zones, Node messaging and peripheral expectations.

---

## 1.5 Automatic Microphone Ducking has been removed

**Severity — High · Regression against HEAD**

[DWS_Core.js:1457–1469](../macros/DWS_Core.js)\
[DWS_Core.js:1718–1720](../macros/DWS_Core.js)\
[DWS_Core.js:2996–3159](../macros/DWS_Core.js)

The working copy replaces `AUTO_DUCKING` with `REINFORCEMENT`.

The previous implementation contained logic for reducing and restoring Ethernet microphone levels during USB or analog presenter activity. That entire execution path has been removed.

The replacement setting is:

- Displayed in Advanced Room Settings.
- Editable.
- Saved to configuration.
- Never consumed by the reviewed runtime to change audio behavior.

The administrator can enable the setting without receiving any corresponding runtime functionality.

This also conflicts with [README.md:194](../README.md) and the repository's [RoomOS audio requirements](../agents/skills/roomos-macro.md).

Presenter Reinforcement and Automatic Microphone Ducking are distinct audio behaviors. The configuration model currently obscures that distinction.

**Recommendation:** Define the intended behavior explicitly. If ducking remains supported, restore it with proper capture and restoration of the previous effective microphone levels, including interrupted calls and automation shutdown.

---

## 1.6 Peripheral monitoring accumulates permanent subscriptions

**Severity — High · Reproduced**

[DWS_Core.js:1274–1326](../macros/DWS_Core.js)

Each Combine operation registers another `ConnectedDevice` subscription.

```javascript
const REG_DEVICES = xapi.Status.Peripherals.ConnectedDevice
  .on(device => {
```

The returned unsubscribe function is never called. Its local scope also prevents later lifecycle functions from accessing it.

After repeated operations, multiple listeners process the same peripheral events.

I confirmed two listeners after two Combine operations.

A more disruptive consequence occurs after Split. I simulated a completed Split followed by an ordinary microphone reconnection.

The old Combine listener reopened the following prompt.

> Splitting Rooms — 0% Complete

There was no active interval to advance or dismiss it.

**Recommendation:** Establish one managed peripheral subscription, scope processing to an active operation, and reconcile events against a current inventory. Dispose of operation-specific listeners and timers on completion, cancellation and failure.

---

## 1.7 Operation completion does not establish operational readiness

**Severity — High · Reproduced**

[DWS_Core.js:2031–2330](../macros/DWS_Core.js)\
[DWS_Node.js:488–520](../macros/DWS_Node.js)

`updateStatus()` combines progress reporting, completion detection, UI rendering and audio initialization.

Several defects follow.

| Condition | Current behavior |
|---|---|
| Navigator discovered | Counted before pairing succeeds |
| Navigator pairing fails | Completion count remains unchanged |
| Microphone disconnects | Previously accumulated count remains |
| Peripheral already connected before subscription | May never be counted |
| Required peripheral never appears | Combine can remain at 90% indefinitely |
| Split reaches its timer threshold | Success is declared regardless of restoration |

I reproduced a successful Combine prompt before the first Navigator configuration command had executed.

Split also advances its timer by 3,000 milliseconds every time `updateStatus()` runs. Peripheral callbacks can invoke it independently of the interval, so progress can advance faster than elapsed time.

**Recommendation:** Track expected peripheral identities, actual connection state and successful pairing separately. Completion should require verified conditions. A deadline should produce a failure or incomplete state with actionable diagnostics.

---

## 1.8 Microphone monitoring can remain disabled across calls

**Severity — High · Reproduced**

[DWS_Core.js:386–490](../macros/DWS_Core.js)\
[DWS_Core.js:3207–3262](../macros/DWS_Core.js)\
[DWS_Audio.js:570–586](../macros/DWS_Audio.js)

The in-call microphone controls replace SAM's configuration with a restricted profile.

At hangup, Core restores the audio connectors and stops SAM. However, `SAM.Stop()` retains its configuration.

The next call starts SAM using that previous restricted profile.

I tested this using the actual Core and Audio implementations with simulated xAPI connectors.

| Action | Active monitoring |
|---|---|
| First call begins | Primary Ethernet, Node Ethernet, USB presenter |
| Audience microphones disabled | USB presenter |
| Call ends | Monitoring stopped |
| Next call begins | USB presenter only |

The interface displayed both microphone groups as enabled.

The audience microphones can therefore carry audio while automatic camera selection ignores their activity.

The underlying problem also affects combinations of audience and presenter toggles. Each toggle independently reconstructs the monitoring profile without retaining both groups' current settings.

**Recommendation:** Maintain explicit audience-enabled and presenter-enabled state. Derive the monitoring configuration from both values and reset them consistently at call boundaries.

---

# 2. Code structure and maintainability

## 2.1 DWS_Core has excessive responsibilities

The Primary runtime is the main architectural problem.

| Function or block | Approximate length | Responsibilities |
|---|---:|---|
| `init()` | 987 lines | Startup, validation, subscriptions, UI handling, microphone and camera controls |
| Confirmation event handler | 370 lines | Workspace transitions, switch control, state persistence, peripheral migration |
| `buildSAMConfig()` | 480 lines | Microphone zones, profiles, thresholds, camera associations |
| `updateStatus()` | 300 lines | Progress, completion, timers, notifications, SAM setup |
| `createPanels()` | 180 lines | XML construction, panel persistence, widget initialization |
| `handleSAMEvents()` | 164 lines | Camera selection, timing and composition |
| `handleCallStatus()` | 153 lines | Call lifecycle, audio restoration, camera controls, UI lifecycle |

These functions operate on shared mutable state and directly invoke external device operations.

A change to workspace membership can require coordinated modifications across all seven areas. The incorrect fixed camera composition is an example of the resulting inconsistency.

### Recommended responsibility boundaries

| Component | Responsibility |
|---|---|
| Workspace controller | Authoritative state and valid transitions |
| Switch controller | VLAN generation, submission and verification |
| Node communication | Commands, acknowledgements, retries and timeouts |
| Peripheral manager | Inventory, migration, pairing and restoration |
| Camera controller | Automatic and fixed compositions |
| Audio controller | Microphone routing, SAM configuration and ducking |
| UI controller | Panel rendering and event translation |
| Persistence | Configuration and reboot-state storage |

These boundaries can initially be implemented within the existing macro files. Separate deployment artifacts would introduce additional installation dependencies.

## 2.2 Duplicated control logic is already producing inconsistent behavior

The RoomOS action-button handlers and alternate-experience widget handlers implement substantially overlapping functionality.

Compare:

- [Core:381–637](../macros/DWS_Core.js)
- [Core:842–1063](../macros/DWS_Core.js)

Both implement automation, manual camera selection, fixed compositions and microphone controls independently.

They have already diverged. For example, disabling automation through the RoomOS action button deactivates Speaker Track background mode. The equivalent manual widget handler does not.

The UI handlers should translate interactions into shared operations such as enabling automation, selecting a fixed composition or changing microphone availability.

## 2.3 Workspace states and audio profiles are conflated

[DWS_Core.js:2514–2994](../macros/DWS_Core.js)

`buildSAMConfig()` uses strings representing both physical workspace membership and microphone availability.

Examples include:

- `Combined Node1`
- `Combined Node1 No Presenter`
- `Combined Node2 No Presenter`
- `Combined No Audience`

This creates a growing matrix of manually maintained profiles.

The physical workspace state, audience availability and presenter availability are independent properties. Representing them independently would eliminate most of the repeated zone definitions and make unsupported combinations explicit.

## 2.4 Asynchronous error handling is frequently ineffective

This pattern occurs throughout Core and Node.

```javascript
try {
  xapi.Config.SomeSetting.set(value);
} catch (error) {
  console.error(error);
}
```

A synchronous `try/catch` cannot catch a later rejection from an unawaited promise.

Affected operations include configuration changes, matrix assignments, audio routing, panel updates and peripheral profiles.

The resulting failure mode is particularly problematic because surrounding code continues as though the operation succeeded.

Critical device operations need an explicit completion and failure policy. Independent operations can be grouped, while dependent changes must be awaited in order.

---

# 3. Additional findings by macro

## DWS_Core.js

| Severity | Location | Finding |
|---|---|---|
| High | [3173–3226](../macros/DWS_Core.js) | Remote Access status is passed through `JSON.parse()` without validating its representation. An object response throws and prevents call handling. An active Remote Access session enters the call-ended branch instead of being ignored. |
| High | [103–117](../macros/DWS_Core.js) | The EQ option-key check executes asynchronously while initialization continues. Its `return` only exits the callback. It also assumes the fourth option-key entry represents AV Integrator. |
| High | [1840–1841](../macros/DWS_Core.js) | Persistence failure is logged but never propagated to the workspace operation. A reboot can restore a state different from the operating state. |
| Medium | [1860–1894](../macros/DWS_Core.js) | Room aliases are interpolated directly into XML. I verified that an alias of `R&D` produces malformed XML in five panel templates. |
| Medium | [505–532](../macros/DWS_Core.js), [3127](../macros/DWS_Core.js) | Camera resets do not update `DWS_CUR_CAMERA`. Subsequent activity from the previously selected camera can be incorrectly suppressed. |
| Medium | [618–631](../macros/DWS_Core.js) | The fixed Rooms and Presenter fallback selects an equal composition without disabling automation. Microphone activity can immediately override it. |
| Medium | [3001–3018](../macros/DWS_Core.js), [3052](../macros/DWS_Core.js) | Hold calculations add future offsets and subsequently require another elapsed interval. The initial hold is effectively 5.7 seconds, and the audience removal threshold is effectively 12 seconds. |
| Medium | [747–828](../macros/DWS_Core.js) | Advanced settings mutate the live configuration before Apply Configuration. Closing without saving does not discard those changes. |
| Medium | [767–826](../macros/DWS_Core.js) | Microphone high thresholds have no enforced limits and can be reduced below the fixed low threshold of 20. |
| Medium | [139–158](../macros/DWS_Core.js) | Presenter detection relies on subsequent status changes without reading the initial detected state. |
| Medium | [1547–1573](../macros/DWS_Core.js) | Node activity checking parses the complete status XML using a regular expression that assumes exact tag formatting. Attributes and alternative representations can invalidate the result. |
| Low | [1528](../macros/DWS_Core.js) | The Node 2 activity check passes `1` as the diagnostic Node number, producing misleading error identification. |

The actual Remote Access response representation requires confirmation against the target RoomOS release. Cisco documents individual [Remote Access session statuses](https://roomos.cisco.com/xapi/domain/?domain=RemoteAccess), and the current code should handle absent sessions, multiple sessions, structured responses and failed reads.

---

## DWS_Node.js

### State management

[Node:164–178](../macros/DWS_Node.js)

The alternate-experience video source handler checks `DWS_SEC.STATE`, which represents the imported startup state. Runtime transitions update `CUR_STATE` instead.

A Node that boots in Split and later combines can continue enforcing Split-specific video restrictions.

The reverse problem occurs when a Node boots in Combined and subsequently splits.

### Delayed configuration can overwrite a newer state

**Severity — High · Reproduced**

[Node:461](../macros/DWS_Node.js)

Split schedules a delayed update to the required touch-panel count after 165 seconds.

The timer is never cancelled or checked against the current workspace state.

I simulated a Split followed by another Combine before the timer expired. The delayed callback changed the touch-panel profile to `Minimum1` while the Node was Combined.

The same problem can occur following initialization in Split.

### WebView lifecycle is inconsistent

[Node:140–160](../macros/DWS_Node.js)\
[Node:191–235](../macros/DWS_Node.js)\
[Node:364–374](../macros/DWS_Node.js)

`startWebApp()` is called unconditionally during Combined startup and Combine command handling. It is also called inside `setSecondaryConfig()` for the alternate experience.

That creates two problems.

- Alternate-experience Nodes can receive duplicate WebView display requests.
- RoomOS Nodes can receive a WebView display request without a corresponding clear request during live Split.

Whether the WebView remains visible after Navigator migration requires physical testing.

### Command handling lacks state guards

[Node:181–281](../macros/DWS_Node.js)

The message handler accepts recognized commands without checking whether they are appropriate for the current state.

A Split Node can process delayed `Closeup`, `Group`, `EndCall`, `Standby`, and `Awake` commands.

The handler should reject commands that do not belong to the current workspace operation.

### Configuration restoration uses assumed defaults

[Node:364–477](../macros/DWS_Node.js)

Split restores hardcoded values for standby, microphone profiles, presentation selection and ultrasound.

Combine also sets the audio volume to 70 without restoring the previous level during Split.

If an installation requires site-specific settings, these transitions can permanently overwrite them. The runtime needs a defined distinction between blueprint-owned settings and settings that must be preserved.

---

## DWS_Audio.js

### SAM lifecycle operations are only partially serialized

**Severity — High · Reproduced**

[Audio:511–586](../macros/DWS_Audio.js)

`SAM.Setup()` uses an operation queue. `SAM.Start()` and `SAM.Stop()` bypass it.

These operations can therefore overlap.

I reproduced two failure cases.

| Test | Result |
|---|---|
| Second meter fails during startup | First meter remains running after an explicit Stop |
| Start and Stop issued together | Runtime finishes with monitoring enabled and no callback |

`runtime.monitoring` is set only after every meter starts successfully. Partial startup leaves the runtime without an accurate record of active meters.

**Recommendation:** Serialize all lifecycle operations and track successfully started physical meters individually. Roll back partial startup on failure.

### Callback failures are obscured

[Audio:205–207](../macros/DWS_Audio.js)\
[Audio:265–267](../macros/DWS_Audio.js)

The callback dispatch uses an empty rejection handler.

```javascript
.catch(() => {});
```

Synchronous callback failures disappear. Asynchronous callback promises are also not returned from the surrounding function, so their rejections can escape this handler.

Failures in camera automation can become difficult to diagnose even when SAM itself is processing microphone activity.

### Serial-number resolution can fall back to a stale connector

[Audio:326–377](../macros/DWS_Audio.js)

When Ethernet stream assignments change, SAM reuses the previously resolved configuration.

If the original serial number can no longer be resolved, the fallback can accept the old numeric connector ID, including an ID absent from the current inventory.

A different microphone subsequently assigned that connector could be associated with the wrong workspace.

For serial-based assignments, a missing device should produce an unresolved zone until its identity is re-established.

### Configuration contains unused behavior

Core specifies `Independent_Rate: 200` for presenter zones, while [Audio:312–321](../macros/DWS_Audio.js) always uses the global sampling interval.

Other configuration fields are accepted without corresponding implementation, including sampling mode and the configurable voice activity detection setting.

The configuration interface suggests capabilities the library does not implement.

### Additional audio issues

- Voice activity starts as `false` and is populated through future events only.
- The voice activity flag can retain stale values across Stop and Start.
- High and low threshold ordering is not validated.
- `PRESENTER_MIC == 'None'` still constructs a microphone zone for analog connector 1 in [Core:2570–2586](../macros/DWS_Core.js).
- Ethernet and standard microphone evaluation duplicate threshold, payload and callback logic.

---

## DWS_Validation.js

This macro has a narrower responsibility, but its lifecycle contains a failure-handling defect.

[Validation:76–99](../macros/DWS_Validation.js)

`receive()` sets `pending = true`, increments `step`, and then performs asynchronous work.

If `publish()` rejects, execution never reaches `pending = false`.

I reproduced a failed result publication followed by additional messages. The helper ignored subsequent requests.

The surrounding installer eventually encounters a failure or timeout.

The helper needs explicit handling for publication failure, including a defined recovery policy for a step that may already have performed a switch save. Retrying a state-changing operation blindly would introduce another problem.

The helper also converts most request failures into `null`, reducing diagnostic precision. Sanitized error categories could distinguish a timeout, invalid response, authorization failure and malformed data without revealing sensitive content.

---

## DWS_Images.js

I decoded and verified all eight embedded PNG assets. Each is a valid 256 × 256 image.

There were no substantive asset changes against HEAD after ignoring line endings.

The main maintenance issue is the size and reviewability of the embedded Base64 content. Asset generation and integrity checks would be useful outside the RoomOS runtime, while preserving its self-contained deployment format.

---

# 4. Security and configuration concerns

## Transport and authentication

The runtime uses Basic authentication with certificate verification disabled for cross-codec and switch communication.

The repository explicitly treats this as a link-local deployment constraint. The implementation still needs stronger enforcement of that boundary.

[Core:1547–1566](../macros/DWS_Core.js)\
[Core:2335–2358](../macros/DWS_Core.js)

- Node hosts are interpolated into authenticated URLs without runtime host validation.
- Raw HTTP error objects are logged in some failure paths.
- Retried requests have no protection against obsolete operations.
- Credentials are stored in generated macro configuration.

Cisco's [HTTP client reference](https://roomos.cisco.com/xapi/Command.HttpClient.Get/) confirms that enabling insecure HTTPS skips certificate validation.

Any hardening should preserve the documented link-local deployment requirements while restricting authenticated destinations and sanitizing logs.

## Advanced Room Settings authorization

[Core:1072–1097](../macros/DWS_Core.js)

The PIN controls which panel definition is displayed. The underlying advanced-setting event handlers do not maintain or check an explicit authorization state.

The page-close event is responsible for restoring the locked panel.

This leaves authorization dependent on UI lifecycle behavior. It also provides no independently enforced expiration for an unlocked settings session.

## Generated configuration compatibility

The current working copy changes several configuration contracts relative to HEAD.

| Configuration | Previous representation | Current representation |
|---|---|---|
| Switch type | `C9K-12P` | `12 Port` |
| Screen count | `1`, `2` | `Single Screen`, `Dual Screen` |
| Audio setting | `AUTO_DUCKING` | `REINFORCEMENT` |
| Software experience | Previously absent | `OS_MODE` |

Replacing runtime macros while retaining older device-local configuration can cause unsupported switch-type errors, skipped matrix configuration and selection of the wrong software-experience branch.

The documented full-reinstallation upgrade procedure reduces this risk. The runtime still lacks a configuration-version compatibility check.

---

# 5. Recommended remediation order

| Priority | Work | Reason |
|---|---|---|
| **P0** | Correct RESTCONF failure propagation and retry handling | Prevent false workspace transitions |
| **P0** | Implement reliable Node command acknowledgement and operation tracking | Prevent divergent codec states |
| **P0** | Freeze and revalidate workspace selections | Protect occupied workspaces |
| **P0** | Derive camera compositions from active membership | Preserve independent workspace isolation |
| **P1** | Replace accumulated subscriptions and timer-based completion | Establish reliable migration and restoration |
| **P1** | Serialize SAM lifecycle and reset call-specific profiles | Restore consistent audio automation |
| **P1** | Resolve the missing ducking implementation | Reconcile documented behavior with runtime functionality |
| **P1** | Correct Node state and delayed configuration handling | Prevent stale operations from overriding current settings |
| **P2** | Consolidate duplicated UI, camera and audio handlers | Reduce behavioral divergence |
| **P2** | Validate configuration, XML and asynchronous failures | Improve reliability and diagnostics |
| **P3** | Separate Core responsibilities and simplify profile construction | Reduce future maintenance cost |

I would address the behavioral defects before undertaking a large structural refactor. The current implementation needs regression tests that establish what each transition is expected to accomplish.

---

# 6. Verification performed

| Verification | Result |
|---|---|
| JavaScript module syntax checks | All five passed |
| Embedded PNG decoding and verification | All eight passed |
| Existing validation-helper test suite | 9 passed |
| Mocked RESTCONF failure handling | Defect reproduced |
| Mocked Node selection change during confirmation | Defect reproduced |
| Partial Three-Way camera composition | Defect reproduced |
| Repeated Combine subscriptions | Defect reproduced |
| Peripheral reconnection after completed Split | Defect reproduced |
| Microphone monitoring across consecutive calls | Defect reproduced |
| SAM partial startup and overlapping lifecycle operations | Defects reproduced |
| Delayed Node touch-panel configuration | Defect reproduced |
| XML parsing with special-character aliases | Defect reproduced |
| Validation result publication failure | Defect reproduced |
| Git diff whitespace checks | Existing working-copy violations detected |

The existing diff contains extensive line-ending and trailing-whitespace changes. These obscure functional changes during review. I left them untouched.

### Remaining device validation

The mocked tests establish JavaScript control-flow defects. They do not establish every physical consequence.

The following still require testing on actual codecs and Catalyst hardware.

- Two-Way and all three Three-Way membership combinations.
- Independent Node video isolation during fixed compositions.
- RESTCONF failures and recovery during ongoing transitions.
- Reboots while Combined and during interrupted operations.
- Navigator migration, pairing and restoration.
- Presenter Track and Speaker Track interactions.
- Ethernet microphone reassignment, thresholds and gain restoration.
- Remote Access status representation and call lifecycle behavior.
- RoomOS and alternate-experience UI rendering.

I did not perform physical RoomOS, Navigator, microphone, camera or switch testing, and I did not independently verify every xAPI path against every supported software release.

---

**The central architectural issue is the absence of a single authoritative workspace transition lifecycle.** The Primary currently treats issuing commands, completing commands, persisting state and establishing operational readiness as loosely related activities. Most of the highest-severity findings originate from that separation.

Correcting that lifecycle should be the first engineering objective.
