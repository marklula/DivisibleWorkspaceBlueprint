# Post Deployment delivery plan

The Divisible Workspace Blueprint has ten implementation phases. Start with **PD-01**. Its evidence determines which release and transport combinations can support the [validation matrix](validation-matrix.md). The work below is planned. A phase is complete only when the listed behavior and applicable regression cases pass.

[Open the simulator and review phase coverage](simulator.md)

## Work sequence

Dependencies indicate prerequisites for acceptance. Fixture design, interface design and test writing can begin earlier. Each item includes automated coverage and the corresponding simulation behavior. Keep runtime and installer changes independently reviewable. Use [AT01–AT16](test-plan.md#automated-and-simulator-acceptance) for the test definitions and [HW01–HW08](test-plan.md#hardware-acceptance) for release evidence.

### Phase 1 — Capabilities and shared validation

| ID | Work and acceptance target | Depends on | Tests |
| --- | --- | --- | --- |
| PD-01 | [Qualify the required readings](qualification.md). Record provider, permission, schema, success, unsupported and negative observations against an identified device and release. Distinguish a relay restriction from a provider restriction. | None | AT01, AT02, AT03 |
| PD-02 | [Pin the runtime revision and gate Deployment](implementation.md#start-with-compatibility). Reject invalid downloads, unsupported role, experience, display encoding, switch model, missing runtime behavior or known permission gap before Deployment writes. | PD-01 | AT01, AT05 |
| PD-03 | [Build the validation engine and result model](implementation.md#records-and-transitions). Missing results and stale evidence cannot pass. Independent tasks remain accessible. Rechecks replace only the matching result and never merge distinct Split occurrences. | PD-01 | AT03, AT05, AT14 |
| PD-04 | [Normalize Cloud and Local observations](implementation.md#shared-engine-and-workflow-boundaries). Verify Webex-only Cloud and direct Local boundaries under authentication failure and timeout. Preserve existing account verification. | PD-01, PD-03 | AT02, AT03, AT07 |
| PD-05 | [Extend the development simulator for both workflows](test-plan.md#simulator-work). Both paths execute the real validation rules offline. Simulated UI, persistence and reports are clearly distinguished from real runs. | PD-03, PD-04 | AT02, AT16 |

### Phase 2 — Equipment and installation context

| ID | Work and acceptance target | Depends on | Tests |
| --- | --- | --- | --- |
| PD-06 | [Capture per-workspace equipment and migration intent](../post-deployment-validation.md#peripheral-validation-before-deployment). Use the correct role and serial or ID for every tracked device. Multiple candidates require a valid assignment. Direct, LAN and standalone schedulers are excluded from migration. | PD-03, PD-04 | AT04, AT07, AT12 |
| PD-07 | [Preserve the reviewed installation at startup success](implementation.md#records-and-transitions). Keep the Webex session for Cloud and direct access in memory for Local. Clear Catalyst credentials, PIN and Cloud Codec credentials after success. No credential-bearing object enters recovery data. | PD-02, PD-06 | AT04, AT05, AT13 |

### Phase 3 — Shared runtime reliability

| ID | Work and acceptance target | Depends on | Tests |
| --- | --- | --- | --- |
| PD-08 | [Verify web installer configuration for each Node](runtime.md#configuration-and-roles). Node 2 receives its own role-specific identifiers. Only intended schedulers migrate. Generate and inspect distinct two- and three-workspace fixtures. | PD-02, PD-06 | AT04, AT05 |
| PD-09 | [Refresh Presenter Track without restarting](runtime.md#presenter-track-and-camera-controls). Late setup works without runtime restart or redeployment. Stale events never choose a previous connector and repeated changes do not multiply listeners. | PD-08 | AT06, AT11 |
| PD-10 | [Make transition delivery and completion reliable](runtime.md#transition-lifecycle). Only selected Nodes receive Combine and only prior members receive Split. Stale commands and delayed replies cannot supersede later transitions. A failed switch operation cannot report success. | PD-08 | AT07, AT08 |
| PD-11 | [Scope fixed views and reset call overrides](runtime.md#presenter-track-and-camera-controls). Node 2 alone uses Primary and Node 2. No unselected source appears. Manual, fixed and automatic modes transition correctly. | PD-08, PD-09 | AT09, AT11, AT12 |

### Phase 4 — Guided navigation and access

| ID | Work and acceptance target | Depends on | Tests |
| --- | --- | --- | --- |
| PD-12 | [Enter guided validation and run readiness](../post-deployment-validation.md#post-deployment-readiness). Continue only after startup succeeds. Check idle Split and fresh complete inventory on every Codec. A missing remote participant does not block earlier setup. | PD-05, PD-07, PD-10, PD-11 | AT03, AT05, AT16 |
| PD-13 | [Keep access scoped and reauthenticate in place](../post-deployment-validation.md#access-and-recovery). A lost session never causes redeployment or a duplicate transition. Wrong identity stops recovery. Valid completed checks survive. | PD-04, PD-07, PD-12 | AT02, AT13 |

### Phase 5 — Presenter Track

| ID | Work and acceptance target | Depends on | Tests |
| --- | --- | --- | --- |
| PD-14 | [Guide camera-specific setup and the walk test](../post-deployment-validation.md#presenter-track-configuration). Primary is required with either automation default and no dedicated presenter mic. Node guidance stays optional. Cloud never needs direct installation access. | PD-09, PD-12, PD-13 | AT06, AT11 |

### Phase 6 — Combine, Split and restoration

| ID | Work and acceptance target | Depends on | Tests |
| --- | --- | --- | --- |
| PD-15 | [Monitor the full scenario sequence and restoration](validation-matrix.md#transitions). Observe matching source departure, target identity and final role. Confirm unselected isolation and usable controls. No VLAN verification. | PD-10, PD-12, PD-13, PD-14 | AT07, AT08, AT12 |

### Phase 7 — All-rooms media tests

| ID | Work and acceptance target | Depends on | Tests |
| --- | --- | --- | --- |
| PD-16 | [Guide the manual test call and interruptions](../post-deployment-validation.md#required-test-call). No automatic dial, hangup, account capture or unrelated call recognition. Check in-call default, actual control surface and call end. | PD-15 | AT09 |
| PD-17 | [Validate room audio and applicable controls](../post-deployment-validation.md#room-audio-coverage). Record one audio result per workspace and distinct original and final delay. Only the technician adjusts settings on the Primary Navigator. | PD-16 | AT09, AT10 |
| PD-18 | [Validate video, layout and bidirectional content](../post-deployment-validation.md#displays-and-content-sharing). Verify both sharing directions, audio where applicable, stop/resume and Node source isolation. No per-method requirement. | PD-11, PD-16 | AT09, AT11, AT12 |

### Phase 8 — Failure handling and resume

| ID | Work and acceptance target | Depends on | Tests |
| --- | --- | --- | --- |
| PD-19 | [Guide independent retries and failed Split recovery](../post-deployment-validation.md#monitoring-and-recovery). State conflicts block normal transitions while recovery remains available. Rechecks are read-only and never restart, split, redeploy or force a Node. | PD-15, PD-16 | AT07, AT08, AT09, AT14 |
| PD-20 | [Save and resume interrupted installations](implementation.md#persistence-and-privacy). Recover after refresh, closure, expiry and sign-out. Check schema, age, role identities, revision and live conditions. Refuse a stale overwrite or mismatched scope. | PD-07, PD-13, PD-19 | AT13, AT16 |

### Phase 9 — Reporting and handoff

| ID | Work and acceptance target | Depends on | Tests |
| --- | --- | --- | --- |
| PD-21 | [Build the Validation Summary](../post-deployment-validation.md#validation-summary). Only complete required results and current restored Split enable Finish. Incomplete offers export, details, Resources, outstanding checks and Save and Exit. | PD-17, PD-18, PD-19, PD-20 | AT03, AT14, AT15 |
| PD-22 | [Generate the standalone validation PDF](../post-deployment-validation.md#post-deployment-validation-report). Verify five optional identification fields, automatic date, optional acknowledgment and existing aliases. No additional workspace names or retry history. | PD-21 | AT14, AT15 |
| PD-23 | [Complete handoff and return Home](../post-deployment-validation.md#handoff-and-completion). Only an eligible technician-confirmed Finish following export or explicit decline clears the record, releases access and shows Home success. | PD-21, PD-22 | AT13, AT15 |

### Phase 10 — Physical acceptance and documentation

| ID | Work and acceptance target | Depends on | Tests |
| --- | --- | --- | --- |
| PD-24 | [Qualify the release and reconcile web installer instructions](test-plan.md#hardware-acceptance). Provide sanitized evidence for each supported combination, partial calls, repeated cycles, recovery and actual Webex capabilities. Track blocked and untested variants separately. | PD-05, PD-10, PD-11, PD-23 | AT01–AT16 and hardware |

## Decision coverage

The nine design rounds established the requirements below. Question numbers are traceability references. The linked specifications incorporate all amendments and exclusions.

| Round | Decisions | Implementation scope |
| --- | --- | --- |
| 1 | Q1–Q6 | [Verification boundary](../post-deployment-validation.md#when-an-installation-is-verified), human control and one all-rooms call. PD-02, PD-03, PD-15, PD-16, PD-21 |
| 2 | Q7–Q13 | [Access and evidence](implementation.md#records-and-transitions), fresh observations and resumption. PD-03, PD-04, PD-07, PD-12, PD-13, PD-20 |
| 3 | Q14–Q20 | [Primary tracking](runtime.md#presenter-track-and-camera-controls), including dynamic refresh in place of a restart for Q19. PD-09, PD-14, PD-18 |
| 4 | Q21–Q29 | [Peripherals and room independence](../post-deployment-validation.md#combine-and-split-validation). Q27 excludes Post Deployment VLAN validation. PD-06, PD-08, PD-10, PD-15, PD-19 |
| 5 | Q30–Q40 | [Audio](../post-deployment-validation.md#room-audio-coverage). Q32 is per workspace. Q31, Q33 and Q34 exclude live meters, guided threshold tuning and installer calibration writes. Q35 and Q37 introduce no feature or validation requirement. Q40 runs on every Split. PD-06, PD-15, PD-17 |
| 6 | Q41–Q52 | [Video and sharing](../post-deployment-validation.md#displays-and-content-sharing). Q49 excludes method selection and per-method validation. PD-06, PD-11, PD-15, PD-18 |
| 7 | Q53–Q63 | [Guidance and recovery](../post-deployment-validation.md#guided-validation), manual calls, independent retries, seven-day resume and incomplete reports. PD-10, PD-12, PD-13, PD-16, PD-19–PD-22 |
| 8 | Q64–Q74 | [Handoff](../post-deployment-validation.md#validation-summary). Q66 omits both extra workspace fields. Q70 excludes resolved issue history. PD-21–PD-23 |
| 9 | Q75–Q85 | [Shared engine, release checks](implementation.md#start-with-compatibility), common runtime, simulator, hardware, sequencing and specification. PD-01–PD-05, PD-08–PD-11, PD-24 and this delivery plan |

## Release constraints and source differences

- The installer currently offers both experiences. Its [device checks](../../installer-site/src/device.js) use RoomOS 27.1 and limit Teams selection to Codec Pro G2. The working README describes 27.1.1 and Teams support while earlier release material differs. Do not infer the minimum version or Teams eligibility from the picker. Confirm the pinned release, documented constraints and hardware results in PD-01 and PD-24.
- Cover Cisco Rooms on eligible Codec Pro, Codec Pro G2 and Codec EQ or Room Kit EQ, including AV Integrator on a Primary EQ. Preserve Standard Room Type and the documented Catalyst 9K baseline of IOS XE 17.15 or the selected release’s stricter requirement. Use supported switch and topology combinations only. Do not infer support from fixture port counts.
- Local macro revisions and guide drafts can differ from main. The installer pins one revision per Deployment. Source line links in this specification refer to the reviewed working copy and may move. Qualify the actual fetched revision and distinguish it from locally modified files.
- The existing installer README describes a two-item checklist. Reconcile obsolete names, startup assumptions, scheduler attachment, presenter trigger expectations and guide links with the selected release before handoff.
- Existing ownership, license, custom-code disclaimer, supported devices and Webex-only policy remain in force. No change to Catalyst templates, ports, wiring, production sites or publication is part of this delivery plan.
