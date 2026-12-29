# Node Codec deployment plan

> Run fresh installation and recovery through the [matched web installer](../installer-site/README.md). This document records the Node-side sequence. The current package inventory and startup evidence are defined by the [manifest](../macros/manifest.json), [migration tracker](native-libraries/README.md), and [verification record](native-libraries/verification.md).

The Divisible Workspace Blueprint web installer deploys Node Codecs for Cisco Rooms Experience and Microsoft Teams Rooms Experience. Two-Way deploys Node 1. Three-Way deploys Node 1 and Node 2. The first release covers new installations. The [Node deployment decision](adr/0003-web-installer-deploys-node-codecs-directly.md) and [Primary activation decision](adr/0002-web-installer-stages-primary-before-activation.md) set the order.

## Preflight

- At **Begin Deployment**, Local Workflow uses direct Codec sessions and Cloud Workflow uses Webex exclusively. Confirm the Node's serial number, supported codec model and RoomOS release, and idle call state. Verify required baseline settings and confirm macro capacity before the first write.
- Read `xStatus SystemUnit PrimaryPlatformExperience` for each Node through the selected workflow. A missing response, an unsupported value, or an experience that differs from Room Architecture stops Deployment before macro writes. [Cisco xAPI reference](https://roomos.cisco.com/xapi/Status.SystemUnit.PrimaryPlatformExperience)
- Use **Connect / Pair Room Schedulers** in Installation Readiness and the peripherals observed for each Node. Include a scheduler ID in Node state when the room design calls for a scheduler that migrates and the Node reports its ID. Microsoft Teams Rooms schedulers are configured in Standalone mode on separate LAN connections. [Installer readiness](../installer-site/src/workflow.js#L75)
- Load the complete Node package from the same pinned source revision used for the Primary. The manifest declares `DWS_Node`; the installer generates `DWS_State` for each Node with its verified platform, screen count, and applicable Navigator IDs. [Package contract](native-libraries/contracts.md#package-contract) · [Payload planner](../installer-site/src/plan.js)

## Stage and start the Nodes

1. After Primary staging, stage and read back the complete Node package, including generated `DWS_State`, on every required Node. Confirm all required files are inactive before activation.
2. Start Node 1 and restart its macro runtime. Verify these ordered messages from the latest `DWS_Node` start and check the installed package and activation flags before proceeding. [Startup evidence](../installer-site/src/deployment-evidence.js#L29)

   ```text
   DWS: Starting up as Node.
   DWS: Node startup readiness verified.
   ```

3. In Three-Way, repeat the same startup checks on Node 2 after Node 1 passes. Allow Primary startup after every required Node passes. Functional Combine/Split checks belong to Post Deployment. [Installer matrix](native-libraries/verification.md#installer-matrix)

## Failed deployment

Stop at the failure and show the Node, stage, and reason, such as an experience mismatch, package readback failure, or missing readiness evidence. A failed write or an expired verification window ends the run.

Offer **Retry Deployment** again in the same installer session. The next run repeats preflight, staging, and startup verification for the full Device Scope, including a Node that started successfully in the failed run. Before replacing an active Blueprint runtime, verify that the current session owns the interrupted installation and that the saved state is Split.

## Implementation and validation

- The installer executes this flow and validates the package, experience, readiness, and recovery contracts. Consult the [runtime and installer contracts](native-libraries/contracts.md) and [N12 verification](native-libraries/verification.md#n12-regression-and-instruction-review) for current evidence and outstanding physical qualification.
- Qualify the exact `PrimaryPlatformExperience` values on supported codecs, baseline readbacks, and readiness timing across macro runtime restart. Exercise each release-supported experience, Two-Way and Three-Way, and both supported display counts.
- Exercise an experience mismatch before writes, stale startup evidence from a previous restart, and a Node 2 staging failure before either Node starts. Test a Node 2 startup failure after Node 1 starts, then verify a full retry in the same session. Check that a fresh session protects an already active in-service Node.
