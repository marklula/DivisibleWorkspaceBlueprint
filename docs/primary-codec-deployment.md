# Primary Codec deployment plan

> Run fresh installation and recovery through the [matched web installer](../installer-site/README.md). This document records the Primary-side sequence. The current package inventory and startup evidence are defined by the [manifest](../macros/manifest.json), [migration tracker](native-libraries/README.md), and [verification record](native-libraries/verification.md).

The Divisible Workspace Blueprint web installer stages and starts the Primary Codec for new Two-Way and Three-Way installations in Cisco Rooms Experience and Microsoft Teams Rooms Experience. The Primary owns Workspace State and coordinates Combine and Split. Follow the [Primary staging decision](adr/0002-web-installer-stages-primary-before-activation.md) and the [Node Codec deployment plan](node-codec-deployment.md) as one Deployment flow.

## Preflight and inputs

- Use one codec credential pair across the Device Scope. The installer takes it from Local Sign-In or the Cloud Workflow’s Local accounts step. The Primary runtime uses it to connect to every required Node. Retain the pair in the installer session until Deployment and any full rerun in that session are complete. [Primary runtime login](../macros/DWS_Communication.js#L106)
- Use the successful **Switch Validation** result for the current installation. Use the Catalyst RESTCONF credentials from that step when generating `DWS_Config`. Keep credential values and the Advanced Settings PIN out of summaries and progress messages. [Switch Validation](../installer-site/src/workflow.js#L2275)
- Before the first write, verify the Primary's identity, idle call state, required baseline settings, Software Experience, supported hardware and software, required video input connections, and macro capacity. Check the AV Integrator option on a Primary Codec EQ. Use the same device-level Software Experience check specified in the Node plan. [Existing Primary checks](../installer-site/src/deploy.js#L293)
- Load the complete Primary package from one pinned source revision. The manifest declares the Primary entry and all Primary libraries; the installer generates `DWS_Config` and `DWS_State` for this codec. Do not stage a partial hand-selected list. [Package contract](native-libraries/contracts.md#package-contract) · [Payload planner](../installer-site/src/plan.js)

## Staging and activation order

1. Apply and read back the preliminary Primary video and audio settings for the verified codec model, Software Experience, and room topology. The recipe covers connector labels and visibility, applicable output resolution and HDCP settings, and the platform's manual audio routing setting. [Primary settings](../installer-site/src/plan.js)
2. Stage and read back the complete manifest package on the Primary, including generated `DWS_Config` and `DWS_State`. Confirm all required files are inactive and the initial state is Split.
3. Complete Node Staging for every required Node.
4. Start and verify Node 1, then Node 2 in Three-Way. Start the Primary last. The installer verifies fresh startup and readiness evidence against the exact staged package before advancing. [Installer matrix](native-libraries/verification.md#installer-matrix)

## Primary Startup Verification

Use the installer's current-start verification and readiness checks. After restarting the macro runtime, the installer checks for these ordered messages from the latest `DWS_Core` start and verifies the installed package and activation flags. [Startup evidence](../installer-site/src/deployment-evidence.js#L29)

```text
DWS: Starting up as Primary Node.
DWS: Primary startup readiness verified.
```

Check the Link-Local Switch registration as a local `ControlSystem` peripheral on the Primary. The switch serial from Switch Validation identifies the expected entry in the Primary's connected peripherals. Show a warning if local registration fails to complete. [Primary registration code](../macros/DWS_Switch.js#L201) · [Cisco Peripherals Connect reference](https://www.cisco.com/c/dam/en/us/td/docs/telepresence/endpoint/roomos-2602/api-reference-guide-roomos-2602.pdf#page=369)

Configure Presenter Track on the Primary during Installation Readiness. Check Presenter Track and Combine/Split on hardware after Deployment. [Installer workflow](../installer-site/README.md#installer-workflow)

## Failed deployment and validation

A staging or startup failure ends the run and shows the failed codec, step, and reason. **Retry Deployment** repeats the full flow in the same installer session, including every required Node and the Primary. The installer checks package ownership and saved Split state before replacing an active runtime. See [deployment and recovery](native-libraries/contracts.md#deployment-and-recovery).

- Qualify each supported Primary codec family and Software Experience against one matched release on actual devices. Verify baseline and experience readbacks, preliminary settings, generated configuration, and current-start readiness evidence.
- Exercise Primary staging failure before any Node starts, incomplete Node startup before Primary readiness, missing and stale startup evidence, and a recently rebooted Primary. Test a failed Primary startup followed by a full same-session retry.
- Test local control-system registration success and failure on the Primary. Verify the warning behavior while the startup gate passes. Verify the Primary can reach all required Nodes and coordinate the Link-Local Switch during functional Combine/Split testing.
