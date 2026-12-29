# Divisible Workspace Blueprint Installer

The web installer guides you from Room Architecture through Installation Readiness, Deployment, and Verification. Start at Home, select your Room Architecture, confirm the physical installation is ready, and choose your installation workflow. Use the web installer for fresh installations only. The installer and macros ship together as one matched release.

## Run locally

```sh
npm ci
npm test
npm run dev
```

`npm run dev` serves the installer locally and enables the Catalyst startup configuration save on localhost. The GitHub Pages build runs Switch Validation as a read-only check. Room Architecture and Installation Readiness can open without a GitHub connection. At Begin Deployment, the development server loads the manifest and runtime macros from the local checkout. The official installer loads them from the exact upstream `main` commit used to build the site. A preview resolves `main` at Begin Deployment. It uses those files for the capacity check and deployment.

The default installer address is `http://localhost:5180`. To prefill the Local Workflow form on the localhost development server, set `DWS_LOCAL_CODEC_DETAILS` in the Git-ignored `.env.development.local`. Use a JSON object with an ordered `targets` array of `host` and `serial` pairs, and a `credentials` object with `username` and `password`. On the Local Sign-In page, select **Use saved codec details**, review the fields, and select **Connect and Validate** to connect to the Codecs.

### Read-only Webex qualification

For an existing Cisco Rooms lab installation, [configure Webex Sign-In](#configure-webex-sign-in) and open [Webex qualification](http://localhost:5180/qualification.html) on the localhost development server. The same link appears on the localhost Cisco Rooms Cloud Deployment Validation screen. No new Deployment is needed.

1. Select **Sign in to Webex**. Confirm the organization, choose Two-Way or Three-Way and check each Codec serial number in Primary and Node order.
2. Select **Read installation**. Review **All readings and package comparisons**. Use **Save sanitized JSON** before sampling another room state. **Disconnect** cancels reads and clears the tab's lab session.
3. Record [physical observations](../docs/native-libraries/verification.md#device-qualification) separately. Use the Primary Room Navigator for any planned transitions. The tool performs no transitions, writes or restarts.

The [lab probe](../docs/post-deployment/qualification.md#existing-installation-on-localhost) uses a separate in-memory session. It requests no Device write scope. Webex requires the xAPI command scope for read commands. This tool cannot approve a release or unlock Deployment Summary.

### Simulate Deployment

Run `npm run dev -- --port 5181` and open [Deployment Simulator](http://localhost:5181/simulator/). **Successful deployment** uses Cisco Rooms Experience and **Microsoft Teams Rooms deployment** uses Microsoft Teams Rooms Experience. Both use a Two-Way setup with Codec Pro G2 and a C9200CX-8P. **Node 2 startup timeout, then full rerun** uses Cisco Rooms Experience and a Three-Way setup with a C9200CX-12P. Select **Start simulation** and use the room setup and test inputs shown on the page. The simulator uses the installer’s Local Workflow with in-memory codec and Catalyst fixtures.

The Microsoft Teams Rooms scenario supplies fixture macros that match the installer’s Teams runtime contract and simulated startup logs. For a physical deployment, the runtime macros on `main` must pass the installer’s compatibility check.

The **Command log** lists requests in issue order with the stage, deployment run, codec, host, parameters, and result. Credential fields are redacted and macro saves show the body size. Select **Download log** to save the trace as JSON Lines. In the timeout scenario, **Retry Deployment** starts the full deployment again in the same session.

**Show progress at demo speed** gives simulated Deployment responses a short delay so you can follow each codec through preflight, staging, and startup in the Command log. Clear it before starting a simulation to use the normal fixture response timing.

## Installer workflow

1. **Room Architecture and Switch Preparation.** After **Start installation**, choose Two or Three rooms, the Software Experience, and the Catalyst model. Choose the installed Codec model for the Primary Codec and each Node. The Microsoft Teams Rooms picker offers Codec Pro G2. Choose one shared Screen Configuration, **Single Display** or **Dual Display**, for the room. The deployment planner uses that count for every Node. Complete the **Switch Preparation** checklist in order. In Step 2, select **Download ciscortr.cfg** to get the file for your model and room count. Copy it to the root of a 4 GB FAT32 partition. Safely eject the USB drive and insert it into the front USB port of the powered-off, factory-fresh Catalyst. Power on the Catalyst with the Codecs off, wait six minutes for the first boot, and leave the switch powered on.
2. **Installation Readiness.** Review the wiring PDF selected from the room count, Primary Codec model, Catalyst port count, and Software Experience in **Room Architecture**. Select the preview to open the full-screen viewer. Scroll over the diagram or use the zoom buttons to read the port labels. Drag to move around at higher zoom levels. **Fit to screen** restores the whole diagram. Select **Close** or press Escape to return. For mixed Codec models, use the approved room design to check the Primary Codec reference. Complete the confirmations in order. Confirm that the room wiring follows the selected reference and that all Codecs are powered on and registered with the required software. Configure Presenter Track in the Primary Workspace. Presenter Track in Node Workspaces and Room Scheduler setup are optional. If using Room Schedulers, follow the setup instructions for the selected Software Experience.
3. **Choose an installation workflow.** Pick **Cloud Workflow** to select Codecs in Collaboration Control Hub, or **Local Workflow** if you have their addresses and credentials. Both Software Experiences use the same controls and requirements for the chosen workflow.
4. **Cloud only: Webex Sign-In and local accounts.** After sign-in, the installer lists online devices matching the Codec models and Software Experience in Room Architecture. Assign one Primary Codec and one Node Codec per additional room. The installer verifies RoomOS 27.1.1 or later on every selected Codec through Webex before reading local accounts. **Use Existing Account** lists active Admin usernames shared by all selected Codecs. Select a shared username, enter its password and select **Validate credentials**. The installer uses Webex to have the Primary check each Node and Node 1 check the Primary. Every authenticated read must match the selected Codec’s serial number. Alternatively, choose **Add Common Account**, enter a username and matching passwords, review the changes, and apply them. Webex creates missing accounts and updates the password where that username already has an active Admin account. The installer holds Webex access for up to three hours, subject to provider expiry.
5. **Local Workflow only: Local Sign-In.** Enter the address and serial number for each Codec and use one local administrator account across all Codecs. Open the installer from a computer on the management network, trust each Codec’s HTTPS certificate in its Web UI, and allow browser local network access if prompted. Before continuing, the installer verifies that every Codec runs RoomOS 27.1.1 or later, matches its expected serial number and Software Experience, and grants local administrator access. The connected Codec cards show the installed version. The Software Version column shows the validation state.
6. **Peripheral Validation.** Cloud Workflow reads each selected Codec’s peripheral and camera status through Webex xAPI. Select **Refresh peripherals** to read it again. Local Workflow uses the inventory from Local Sign-In. Review the Room Navigators by role and cameras, microphones, and speakers by type and serial number. Confirm that the tables list all expected peripherals before continuing.
7. **Switch Validation.** Enter the Catalyst RESTCONF credentials. Cloud Workflow uses Webex xAPI `HttpClient.Get` on the Primary Codec to check the Catalyst model, hostname (`dws-switch`), IOS XE version (17.15 or later), management VLAN interface, and room access port layout. Local Workflow runs the same Catalyst checks through the Primary Codec connection from Local Sign-In. The localhost installer rechecks and saves the switch through the idle Primary Codec after a passing local check or during Deployment preflight through Webex after a passing cloud check. The Pages build checks the running configuration. These requests use RoomOS `HttpClient AllowInsecureHTTPS` to skip the switch certificate check when allowed by the Primary Codec.
8. **Configuration Options.** Choose **Automation Enabled** or **Automation Disabled**. Select a Dedicated Presenter Microphone or **None**. Each detected Cisco microphone on the Primary Codec appears with its serial number when available. To select a Cisco Presenter Microphone, the Primary Codec needs another Cisco microphone with a known serial number for audience pickup. Choose **Yes** or **No** for Local Reinforcement. **Yes** is available only with a USB or Analog presenter microphone. Enter an Advanced Settings PIN and a room alias for each Node. Complete every field before continuing to Installation Summary.
9. **Installation Summary.** Review the Room Architecture, readiness confirmations, Codec identities and peripherals, Catalyst validation, and Configuration Options. Select **Continue** to open Deployment.
10. **Deployment.** Select **Begin Deployment** and confirm, then follow preflight, staging, and startup for each Codec. The installer checks all Codecs before writing, stages the Primary first, and verifies the complete inactive package on every Codec. It activates the entry macro, restarts the macro runtime and verifies startup on Node 1, then Node 2 if present, then the Primary. On failure, select **Retry Deployment** and confirm to run the full deployment again in the same session. The matched package must support the selected Software Experience and switch port count. Cloud Workflow uses Webex xAPI and Device Configurations for deployment and blocks preflight if Webex does not expose a required command on a selected Codec. For localhost that includes the Catalyst save command on the Primary Codec. The installed Blueprint still uses the room network for its Codec-to-Codec and Catalyst operations.
11. **Post Deployment.** At **Deployment complete**, record the startup results and any switch warning before selecting **Continue** to open **Deployment Validation**. Both workflows automatically check each Codec, its installed macros and its peripherals, then verify switch registration. All supported room designs use the same checks without a release catalog. If the installer cannot confirm local preview, check each workspace on site. Use **Check Again** to repeat the reads without redeploying. **Deployment Summary** and **Export PDF** require every automated check to pass. Test Combine and Split from the Primary Workspace and record the [physical results](../docs/native-libraries/verification.md#device-qualification) separately. Select **Resources** to open the Resources dialog.

Select **Resources** at the bottom of the progress menu on any page to open the Webex community link and the End User Guide download from main. Close the dialog to resume the current page.

The progress rail shows your current step. Choose **Continue** to advance or see which requirements are still incomplete. To change earlier choices, choose **Start over** and confirm the warning. This returns you to Home and clears the installer session. Changes already applied to Codecs or the Catalyst switch stay in place.

The 48-port Catalyst models use ports 1–24 and 25–48 for VLANs 100 and 200 in Two-Way rooms. Three-Way rooms use ports 1–16, 17–32, and 33–48 for VLANs 100, 200, and 300. The Codec connection is the last port in each block. Add model and topology files under `switch-configs/2Way/<model>/ciscortr.cfg` or `switch-configs/3Way/<model>/ciscortr.cfg` to include them in the next installer build.

## Installer analytics

When configured for analytics, the official hosted Divisible Workspace Blueprint installer sends an event to Aptabase when you first confirm **Begin Deployment** and another when all automated **Deployment Validation** checks first pass. Both events include the room count, selected Codec model for each role, shared Screen Configuration, Software Experience, Catalyst model, and Cloud or Local Workflow choice.

At first confirmation, the installer also sends each selection as a separate event so Aptabase can tally choices such as `Primary · Codec EQ` and `Workflow · Local`. Two-Way sends seven selection events. Three-Way sends eight because it includes Node 2. Validation and retries never repeat these selections as separate events.

The installer excludes sign-in details, device identifiers and addresses, room aliases, Configuration Options, logs, individual check results, and report contents. [Aptabase](https://aptabase.com/docs) also processes timestamps, a temporary session identifier, browser and operating system information, SDK version, and locale. It uses the browser connection's IP address to derive approximate location and a daily anonymous identifier.

Collection applies automatically to both workflows on the configured site worldwide. There is no in-app control. Localhost, previews, forks, the simulator, and Webex qualification remain outside collection. Installation can continue if Aptabase is unavailable. See the [measurement plan](../docs/installer-analytics.md) for how completion is counted.

## Configure Webex Sign-In

Register a temporary Webex integration named **Divisible Workspace Blueprint Installer (Local Test)** with these scopes.

- `spark-admin:devices_read` for device inventory, details, and configuration readback.
- `spark-admin:devices_write` for Device Configurations and applying `divisible_workspace_blueprint` and `dws` when requested.
- `spark:xapi_commands` for account management, Catalyst checks, and macro deployment.
- `spark:xapi_statuses` for peripheral, camera, and Codec status through Webex.
- `spark:people_read` for the signed-in name, email, and available profile photo.
- `spark-admin:organizations_read` for the signed-in organization name.

Register `http://localhost:5180/` as the exact redirect URI, including the trailing slash. The installer uses the Client ID for the Webex implicit flow. The token persists across reloads of the installer tab in `sessionStorage`. It expires after up to three hours or when Webex expires it, whichever is sooner. Signing out, starting over, finishing, or choosing Local Workflow clears the Cloud Workflow session.

For localhost, set `VITE_WEBEX_CLIENT_ID` in the Git-ignored `.env.development.local`. Restart `npm run dev`, open `http://localhost:5180/`, and choose Cloud Workflow. Webex blocks direct browser API calls from localhost, so the dev server forwards the installer's supported device API requests.

The installer requests all six scopes in one sign-in. It asks you to sign in again when the requested scope list changes. Open **Account** for the exact expiry times and sign-out.

## GitHub Pages build

The manual [Build official installer](../.github/workflows/build-official-installer.yml) workflow builds an artifact from the main repository's `main` branch without publishing it. See [official build configuration](../docs/installer-analytics.md#official-build-configuration) for the required URL and Aptabase settings.

Run `npm run build` to generate the Pages site in `dist/`. Run `npm run preview` to serve that build locally. The manual **Build installer preview** workflow runs the same build via `npm run build:pages` and uploads `installer-preview` as an artifact. Previews disable Webex Sign-In and analytics.

### Production service configuration

1. [Create a Webex integration](https://developer.webex.com/my-apps/new/integration) named **Divisible Workspace Blueprint Installer (Production)**. Use the [six scopes above](#configure-webex-sign-in) and the single redirect URI `https://devicescoe.github.io/DivisibleWorkspaceBlueprint/`. Keep the trailing slash. Keep the localhost integration separate.
2. In the upstream repository's [Actions variables](https://github.com/DevicesCoe/DivisibleWorkspaceBlueprint/settings/variables/actions), set `INSTALLER_URL` to that same URI.
3. In the upstream repository's [Actions secrets](https://github.com/DevicesCoe/DivisibleWorkspaceBlueprint/settings/secrets/actions), set `WEBEX_CLIENT_ID` to the production Client ID and `APTABASE_EU` to the approved Aptabase App Key. Both values are visible in the browser build. Never supply a Webex client secret, access token or administrative key.

GitHub Actions supplies the full upstream commit as `GITHUB_SHA`. The official workflow maps the three settings to `VITE_INSTALLER_URL`, `VITE_WEBEX_CLIENT_ID` and `VITE_APTABASE_APP_KEY` for `npm run build:official`. A missing or malformed App Key disables analytics. Configure these settings only upstream. Creating a Pages deployment workflow requires explicit approval.
