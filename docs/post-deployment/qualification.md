# PD-01 — Qualify the required readings

**Divisible Workspace Blueprint · Read-only lab diagnostics**

The [evidence requirements](implementation.md#evidence-sources) guide the investigation. The [lab probe](../../installer-site/scripts/qualify-readings.mjs) exercises read access. The [validation matrix](validation-matrix.md) defines what passes. No release or transport is qualified by the fixtures below. In particular, R02 needs a live runtime reading on every Codec. The localhost Webex relay accepts the runtime status command without arguments. [N12](../native-libraries/verification.md#automatic-deployment-validation) removed release qualification as a prerequisite for automated checks.

## Role and transport coverage

Use the reviewed role order. Node 2 exists only in Three-Way. Each cell applies independently to Local and Cloud. **Before** means test access before writes. **After** means collect the installed value only after activation. Both means repeat after activation. **C** allows documented physical substitution only for the named Confirmable Check. **A** always requires automated evidence. **W** is advisory. Technician observations remain required separately.

| Check and signal | Primary | Node 1 | Node 2 | Local | Cloud | Localhost relay |
| --- | --- | --- | --- | --- | --- | --- |
| R01 identity, platform, release, experience | Before A | Before A | Before A | S | S, D | Admits |
| R01 Primary EQ AV Integrator | Before A | — | — | S | S | Admits |
| R03, C01 active calls | Both A | Both A | Both A | S | S | Admits |
| R04, C13 sharing and preview | Both C | Both C | Both C | S | S | Admits Mode and indexed SendingMode |
| R05, M02, M03, M08 peripheral identities, roles, connectivity | Both A | Both A | Both A | S | S | Exact field set only |
| M05 camera and speaker routing | Both C | Both C | Both C | S | S | Inventory only |
| R07 ControlSystem registration | After W | — | — | S | S | Inventory only |
| P01 Presenter Track setup | Both C | Optional P03 W | Optional P03 W | S, F | S, F | Blocks tracking paths |
| R02 inventory, runtime and log access | Before A | Before A | Before A | X | X | Admits runtime and its schema |
| R02 staging readback, activation, fresh startup and live runtime | After A, Core | After A, Node | After A, Node | X | X | Admits runtime |
| R05, M01 inactive DWS_State | After A | After A | After A | X | X | Admits named read |
| R06 Room Controls | After C | — | — | S | S | Blocks |
| M01 standby corroboration | — | Both | Both | F | F | Admits Standby.Control |
| M09 audio paths, M11 and C11 display paths | Both C | Both C | Both C | S | S | Blocks |
| C05 and M09 Primary Output Delay | Both C | — | — | F | F | Blocks |

Local uses the installer’s authenticated administrator session over WSS. S, F and X mean JSXAPI status, configuration and command respectively. The account must be able to execute the actual read. Inventory access alone does not establish access to logs or runtime status.

Cloud uses the [Webex API client](../../installer-site/src/webex/api.js) exclusively. Require the selected organization, device ID, xAPI permission and matching serial. Use the [installer scopes](../../installer-site/src/webex/oauth.js) below. Record effective access for each request even if the integration requested the scope.

| Provider | Webex request | Scope to exercise | Expected envelope |
| --- | --- | --- | --- |
| D | GET devices/{id}, people/me, organizations/{id} | spark-admin:devices_read, spark:people_read, spark-admin:organizations_read | Selected device and account organization match the reviewed scope |
| S | GET xapi/status/ with deviceId and repeated name | spark:xapi_statuses | Matching deviceId and nested result tree |
| F | GET deviceConfigurations with deviceId and key | spark-admin:devices_read | Matching deviceId and items[key].value |
| X | GET xapi/schema with deviceId and repeated command, then POST xapi/command/{name} with deviceId and prescribed arguments | spark:xapi_commands | Matching schema entry with commands, then command result for the target |

The [relay test](../../installer-site/test/webex-deployment.test.js) counts upstream requests. A local 404 with zero upstream requests establishes a relay restriction. The same status from Webex establishes only a failed request. Check the direct Webex schema and effective permission separately. A missing schema entry is a candidate restriction. Confirm it with the provider response for that device and release. Never retry Cloud via a Codec address.

## Read contracts and negative controls

Use dot paths below for Webex and space-separated paths for Local. Check the [RoomOS xAPI reference](https://roomos.cisco.com/xapi/) and [Webex xAPI](https://developer.webex.com/devices/docs/api/v1/xapi) against the selected build. The [RoomOS 26.2 reference](https://www.cisco.com/c/dam/en/us/td/docs/telepresence/endpoint/roomos-2602/api-reference-guide-roomos-2602.pdf) documents candidate commands and statuses. It cannot establish 27.x behavior.

| Source | Collect | Negative control or limit |
| --- | --- | --- |
| SystemUnit.Hardware.Module.SerialNumber, ProductPlatform, Software.Version, PrimaryPlatformExperience and Software.OptionKeys.AVIntegrator under SystemUnit | Match normalized serial first. Record exact build, model, experience and applicable option. Recheck scope on reconnect. | Wrong serial ends the sample. A serial match alone cannot identify a runtime revision or Node role. |
| SystemUnit.State.NumberOfActiveCalls | Nonnegative integer. Zero at idle, positive on Primary only during the test call. | Missing or malformed count stays unknown. C02 still requires the intended participant. |
| Conference.Presentation.Mode and Conference.Presentation.LocalInstance | Off, Sending or Receiving and each SendingMode including LocalOnly | Exercise local preview while idle, both sharing directions and stop. An absent branch leaves preview unconfirmed. |
| Peripherals.ConnectedDevice and Cameras.Camera | [Exact Webex field set](../../installer-site/src/webex/peripheral-status.js). Match microphone serial, Navigator ID and role, explicit Connected status and camera serial. Compare both branches. | Missing status, duplicate identity, wrong assignment or missing branch cannot prove arrival or departure. Reconcile camera duplicates across branches. Confirm ControlSystem against prior switch evidence. |
| Cameras.PresenterTrack.Availability, PresenterDetected and configuration Cameras.PresenterTrack.Connector | Available, Off or Unavailable, detection flag, connector number. Compare Video.Input.Connector[n].CameraControl.Mode with the reviewed camera. | Exercise late setup and connector change. Detection cannot replace P02. |
| Video.Output.Connector and Audio.Output.LocalOutput | Output ID, Connected flag, attached connectors and inputs. Compare against the original Split topology. | Counts and connectivity alone cannot prove routing, matrix reset or displayed content. Check actual paths before and after each transition. |
| Audio.Output.{output}.Delay.DelayMs | Read ARC[1], HDMI[2–3], USBInterface[1] and Line[1–6] for Pro, Line[1–2] for Pro G2 or Line[1] for EQ. Record applicable initial, adjusted and restored values. | Check every applicable output. An unreadable value differs from zero. |
| Macros.Runtime.Status without arguments | Confirm the returned field and enum against running and stopped lab states. The fixture uses RuntimeStatus. | Active flags, a command acknowledgement or prior startup cannot establish liveness. |
| Macros.Macro.Get with Content=False | Macro records with Name and Active. Check the active entry and every inactive file against the reviewed role inventory. | Test wrong role, duplicate entry, inactive entry and active state. Preserve Deployment staging evidence separately. |
| Macros.Log.Get with Offset | Use the [ordered startup markers](../../installer-site/src/deployment-evidence.js) after the captured run boundary. | Reject stale, incomplete or out-of-order messages. Never infer initialization from a historic log scan. |
| Macros.Macro.Get with Content=True for each release file and Primary DWS_Config | Compare named source fingerprints and flags with the package and configuration verified during Deployment. | Change a library or configuration and repeat the reads. Discard the source. |
| Macros.Macro.Get with Name=DWS_State and Content=True | Parse the inactive record in memory. Compare the exact [role tuple](validation-matrix.md#transitions). | Reject missing, active or malformed records. Discard content immediately. |
| UserInterface.Extensions.Widget and configuration Standby.Control | Split uses dws_state with value Split and dws_combine. Combined uses dws_combined_details and dws_split. Node standby is On in Split and Off in Combined. | A live Split contradicts saved Combined. Absent widgets prove neither state. Standby is indirect and cannot replace M01. |

The [Two-Way lab](../native-libraries/verification.md#two-way-webex-split-baseline) reported the Running field on both Codecs. An omitted local presentation instance leaves preview unconfirmed. Check it on site.

## Existing installation on localhost

Use the [installer's lab page](../../installer-site/README.md#read-only-webex-qualification) to sample an existing Cisco Rooms installation through Webex. The [server](../../installer-site/server/qualification.mjs) checks the signed-in organization, current inventory and selected devices. It compares the Primary configuration's topology and ordered Node hosts with the selection before reading Nodes. This lab path is separate from automatic validation during a fresh installation.

The dedicated localhost endpoint accepts inventory discovery or a reviewed organization and ordered device IDs and serials. Only the server selects paths and arguments. Its Webex client allows GET requests and two POST commands, `Macros.Runtime.Status` and `Macros.Macro.Get`. A missing schema entry, an unavailable read and a stopped runtime are separate observations. Missing signals remain open. On throttling or timeout, save any partial sample and retry later.

The report includes role, sample time, readings, local package revision, per-module fingerprint comparisons and revision matches from the Primary configuration and Node state. The local package revision alone does not prove installation. Generated files marked `observed` have no original Deployment fingerprint for comparison. Without the restart boundary, the tool skips logs and makes no startup claim. No serials, addresses, credentials or macro source belong in the saved report. Keep the reviewed device mapping separately. Compare samples in Split, Combined and restored Split with the physical checks in [hardware acceptance](test-plan.md#hardware-acceptance).

## Reproduce and record

Run `node --test test/qualification.test.js test/webex-deployment.test.js` in [installer-site](../../installer-site). The [scripted responses](../../installer-site/simulator/qualification.js) exercise both transports offline. The Webex mock returns synthetic schema entries. It does not establish real argument or response support.

| Simulated run | Identified fixtures in role order | Build and design | Observed result |
| --- | --- | --- | --- |
| Local and Webex Two-Way | SIM-PRIMARY, SIM-NODE1 | Codec Pro G2, RoomOS 27.1.1, Cisco Rooms | Serial matched, idle, two tracked devices and one camera per Codec, expected flags, fresh startup, Running and Split |
| Local and Webex Three-Way | SIM-PRIMARY, SIM-NODE1, SIM-NODE2 | Same synthetic build and experience | Same readings with independent Node 2 identity and standby |
| AT01, AT02 negative fixtures | SIM-PRIMARY | Same | Missing runtime schema entry and failed runtime read remain visible despite active flags and startup. Authentication, permission, throttling, invalid path, timeout and malformed JSON stay distinct. |
| AT03 negative fixtures | SIM-PRIMARY, SIM-NODE1, SIM-NODE2 | Same | Wrong serial stops reads. Missing status, unknown role, duplicate ID and missing branches remain visible. Live Split contradicts saved Combined on both roles. |

For hardware, use an authorized lab session and a separate run identifier tied to the reviewed serials in the lab record. Call `qualifyReadings` once per role with the expected serial. Supply only one provider. Local takes the connected JSXAPI client. Cloud takes a Webex client after organization and device selection. The caller closes the session. Repeat with `installed: true` only for an existing lab deployment. Supply the next log offset captured after activation and before restart to check ordered startup. Omission skips log access.

For installed readings, pass the [package fingerprints](../../installer-site/src/installed-package.js) and the generated fingerprints for that codec from Deployment. Use the same baseline on every read.

```js
const expected = installed ? { files: design.files, roles: design.roles, generated: design.rooms[index].generated } : undefined;
```

```js
const local = await qualifyReadings({ role, serial, xapi, installed, offset, expected });
```

```js
const cloud = await qualifyReadings({ role, serial, api, deviceId, installed, offset, expected });
```

The probe collects a sanitized sample. Record schema details, role assignments, signal changes and physical results separately. It does not perform transitions, verify wiring or infer release eligibility. A timeout, throttling or authentication loss ends sampling. Missing results remain open. Do not retain raw replies, addresses, credentials, participant details, logs or macro bodies.

**Pending hardware evidence** applies to all [HW01–HW08](test-plan.md#hardware-acceptance) combinations. For each eligible run, record the hardware acceptance fields, installer and deployed commit, registration, sample time, role, lab identifier, provider, effective permission, path and arguments, exact response field and type, positive and negative observations, unsupported paths and supporting evidence. Distinguish blocked relay requests, denied access, temporary errors and unavailable capabilities. Repeat in Split and Combined with the reviewed topology. Include Node 2 separately. No live device, Webex organization, switch or deployed revision was sampled here.
