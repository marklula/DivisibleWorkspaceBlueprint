# Divisible Workspace Blueprint

This glossary covers the two- and three-way Cisco RoomOS blueprint and the installer workflow described in the pull request context. Verify support for an installer selection against the documentation on main.

## Language

### Workspace topology

**Divisible Workspace**:
A group of adjacent physical workspaces designed to operate either independently or as a combined room.
_Avoid_: divisible room, flex room (unless referring to a customer’s local term)

**Primary Workspace**:
The workspace whose operator initiates and owns a combined-room operation.
_Avoid_: master room, main room

**Node Workspace**:
A secondary workspace that joins the **Primary Workspace** during a **Combined Operation**.
_Avoid_: secondary room, slave room

**Primary Codec**:
The codec in the **Primary Workspace** that coordinates **Combined Operation**.

**Node Codec**:
The codec in a **Node Workspace**, which runs that workspace independently during **Split Operation** and participates in **Combined Operation** when selected.

**Node 1 / Node 2**:
The ordered **Node Workspace** roles. **Two-Way** has Node 1 only, and **Three-Way** has both roles.
_Avoid_: room two / room three when the role, rather than physical order, matters

**Two-Way**:
A **Divisible Workspace** with one **Primary Workspace** and one **Node Workspace**.
_Avoid_: 1+1 when describing the supported product configuration

**Three-Way**:
A **Divisible Workspace** with one **Primary Workspace** and two **Node Workspaces**.
_Avoid_: four-way, n-way (the blueprint supports two- and three-way designs only)

### Operating states

**Split Operation**:
The state in which each workspace functions independently.
_Avoid_: disconnected, uncombined

**Combined Operation**:
The state in which the **Primary Workspace** and one or more **Node Workspaces** function as one coordinated space.
_Avoid_: joined, merged

**Workspace State**:
The named operating relationship between the **Primary Workspace** and its **Node Workspaces**. The states are Split, Combined Node1, Combined Node2, and Combined All.
_Avoid_: mode (use mode only for camera or audio behavior)

**Automation Mode**:
The in-call camera behavior that uses **Presenter Track** and microphone activity to select presenter, audience, or composed views.
_Avoid_: auto camera, speaker mode

**Fixed Camera Mode**:
A user-selected, predefined camera composition that temporarily replaces automatic camera selection.
_Avoid_: manual mode (manual is broader than the fixed compositions)

### Audio and video roles

**Audience Microphone**:
A Cisco Pro Series microphone covering participant seating and used as an audio activity source for audience camera selection.
_Avoid_: room mic, ceiling mic (ceiling is a physical form factor, not the role)

**Presenter Microphone**:
The microphone assigned to capture presenter activity; it may be a Cisco Pro Series, USB, or analog microphone.
_Avoid_: wireless microphone (USB and analog are also valid)

**Presenter Camera**:
The camera assigned to frame the presenter in the **Primary Workspace** during **Combined Operation**.

**Audience Camera**:
The Quad Camera that shows participants in a particular workspace.

**Confidence Monitor**:
An optional display that lets the presenter see the room’s video output while facing the audience.

**Presenter Reinforcement**:
The use of amplified audio to project the presenter’s voice back into the room where it is captured.
_Avoid_: presenter lift (use presenter lift only for a specific customer feature or workflow)

**Primary Output Delay**:
The delay applied to audio outputs in the **Primary Workspace** to synchronize playback across workspaces during **Combined Operation**.

**Presenter Track**:
The device camera capability used to frame and follow the presenter during automated operation.
_Avoid_: speaker tracking (Speaker Track and Presenter Track are distinct device capabilities)

### Physical and administrative roles

**Link-Local Switch**:
The dedicated Catalyst 9K switch that interconnects the workspaces’ codecs and peripherals for this blueprint.
_Avoid_: network switch (too broad)

**Room Navigator**:
A Cisco touch panel used either as an in-room Controller or as an outside-room Scheduler.
_Avoid_: panel (panel can mean a UI extension)

**Booking Navigator**:
The **Room Navigator** assigned to outside-room scheduling and booking.

**Peripheral Migration**:
The change in a peripheral’s Codec assignment from a selected **Node Codec** to the **Primary Codec** during Combine.

**Peripheral Restoration**:
The return of a migrated peripheral to its original **Node Codec** and role during Split.

**Advanced Room Settings**:
The administrator-only settings surface for changing default automation, **Primary Output Delay**, and microphone trigger thresholds.
_Avoid_: admin panel (the RoomOS Control Panel is a different concept)

**Standard Room Type**:
The supported RoomOS room classification for this blueprint.
_Avoid_: generic room, default room

### Installer workflow

**Room Architecture**:
The installer selection that groups the room count, Catalyst switch model, and **Software Experience**.
_Avoid_: room topology (for the installer selection)

**Software Experience**:
The device experience selected in a **Room Architecture**. The installer context names Cisco Rooms and Microsoft Teams Rooms as choices.
_Avoid_: platform (when referring to the selected experience)

**Device Scope**:
The selected **Primary Codec** and the number of **Node Codecs** required by the **Room Architecture**.
_Avoid_: device list, endpoint set

**Webex Sign-In**:
The installer's Control Hub authorization to discover, inspect, and manage cloud-registered devices.
_Avoid_: cloud login

**Local Sign-In**:
The installer's direct authentication to every codec in the **Device Scope**.
_Avoid_: codec cloud sign-in

**Component Confirmation**:
The installer's record that the selected room's equipment, wiring, switch USB preparation, and **Booking Navigator** are ready.
_Avoid_: prerequisite attestation

**Peripheral Validation**:
The installer step for reviewing each Codec's connected peripherals and confirming they are connected to the intended Codec in the **Device Scope**.

**Split Inventory**:
The verified record of peripheral identities, roles, and Codec assignments in **Split Operation** used to check **Peripheral Migration** and **Peripheral Restoration**.

**Switch Validation**:
The installer step after **Peripheral Validation** that checks the observed **Link-Local Switch** configuration through the **Primary Codec**.
_Avoid_: switch certification (for an observed check)

**Configuration Options**:
The installer step after **Switch Validation** where the user reviews the presenter microphone, camera automation, Advanced Settings PIN, and Node room aliases.

**Installation Summary**:
The pre-Deployment review of the selected **Room Architecture**, installation readiness, equipment, and **Configuration Options**.

**Node Staging**:
The part of Deployment that prepares a **Node Codec** for activation. A Node is staged when the installer has verified its inactive runtime and initial **Split Operation** state on the codec.

**Node Startup Verification**:
Confirmation during Deployment that a **Node Codec** loaded its runtime and detected **Split Operation**.

**Primary Staging**:
The part of Deployment that prepares the **Primary Codec** for activation. The Primary is staged when the installer has confirmed its preliminary settings, saved configuration, initial **Split Operation** state, and inactive runtime macros.

**Primary Startup Verification**:
Confirmation during Deployment that the **Primary Codec** initialized its runtime.

**Post Deployment**:
The installer stage after successful Deployment where the technician and installer verify room operation across the **Device Scope**. Passing the required functional checks completes **Deployment Verification**.

**Post Deployment Readiness**:
The check of the deployed **Device Scope** and its initial **Split Operation** before functional testing begins.

**Presenter Track Walk Test**:
An on-site check that **Presenter Track** detects, frames, and follows a presenter in the intended area and stops tracking when the presenter leaves.

**Required Automated Check**:
A **Post Deployment** check that requires a passing device reading.

**Confirmable Check**:
A **Post Deployment** check that accepts documented technician confirmation when the device reading is unavailable. A contradictory reading requires investigation.

**Technician Confirmation**:
A required **Post Deployment** observation of physical behavior or the remote participant’s experience. A device reading alone cannot satisfy it.

**Advisory Check**:
A **Post Deployment** check that can raise a warning without blocking **Deployment Verification**.

**Deployment Verification**:
Confirmation of the installed macros and settings by readback, inspection of initialization logs, and a check of Combine/Split behavior for the **Device Scope**.
_Avoid_: install complete (without verification)

**Installation Verified**:
The outcome when all required checks have passed and every workspace has returned to **Split Operation**.

**Validation Incomplete**:
The outcome when Deployment succeeded but a required check or the final return to **Split Operation** remains unverified.

**Validation Summary**:
The final section of **Post Deployment** showing the installation outcome, current check results, outstanding actions, and last observed **Workspace State**.

**Post Deployment Validation Report**:
The standalone handoff record of the installed configuration, validation evidence, and outstanding work for the **Device Scope**.

### Installer analytics

**Installation Start**:
The first confirmation of Begin Deployment for a fresh installation. Retry Deployment and Check Again belong to the same installation.

**Automated Installation Completion**:
The first time all automated Deployment Validation checks pass for an **Installation Start**. Physical Combine and Split checks remain separate from this milestone.

**Installation Completion Rate**:
The percentage calculated by dividing the count of **Automated Installation Completions** by the count of **Installation Starts** in the same reporting period. Each milestone counts on the date it occurs.
