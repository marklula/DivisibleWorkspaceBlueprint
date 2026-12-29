# Divisible Workspace Blueprint installer analytics plan

This plan covers the official hosted web installer only. Collection requires a configured official build. The [architecture decision](adr/0010-measure-installation-completion.md) explains the scope and the [installer guide](../installer-site/README.md#installer-analytics) describes what technicians share.

## Selection report

The [installer](../installer-site/src/analytics.js) sends one event per selected value at the first confirmation of **Begin Deployment**. These events provide running counts alongside the two milestone events below. The success-rate display remains deferred.

In Aptabase, open **Release → All time → Events**, clear the event filter and select **Count**. The [Events table](https://github.com/aptabase/aptabase/blob/main/src/webapp/features/analytics/dashboard/EventWidget.tsx) lists event names together. Selecting a milestone instead opens a [property breakdown](https://github.com/aptabase/aptabase/blob/main/src/webapp/features/analytics/dashboard/TopEventProps.tsx) for one property at a time, with numeric summaries for `room_count`. Giving each choice a stable event name makes room counts categorical and lets [custom charts](https://github.com/aptabase/aptabase/blob/main/src/webapp/features/analytics/dashboard/custom-widgets/EventsChartWidget.tsx) compare choices over time.

### Rows in the Events table

Use the exact prefix, separator and label shown below. Each row counts confirmed installations with that choice. The example column shows a single Two-Way Local Workflow installation.

| Snapshot field | Example event name | Allowed labels after the separator |
| --- | --- | --- |
| `room_count` | `Rooms · Two-Way` | `Two-Way` for 2, `Three-Way` for 3 |
| `primary_codec` | `Primary · Codec EQ` | Selected Primary Codec model |
| `node_1_codec` | `Node 1 · Codec EQ` | Selected Node 1 Codec model |
| `node_2_codec` | Omitted for Two-Way | Selected Node 2 Codec model for Three-Way only, e.g. `Node 2 · Codec Pro G2` |
| `screen_configuration` | `Screen · Single Display` | `Single Display` or `Dual Display` |
| `experience` | `Experience · Cisco Rooms` | `Cisco Rooms` or `Microsoft Teams Rooms` |
| `switch_model` | `Switch · C9200CX-8P` | Exact model code from `supportedSwitches(topology)` |
| `workflow` | `Workflow · Local` | `Local` or `Cloud` |

The current pickers yield 27 possible selection names plus the two milestones. Aptabase ranks observed rows by count. Categories can be interleaved and unused choices may be absent. Use `installation_started` for the deployment total. The [table percentages](https://github.com/aptabase/aptabase/blob/main/src/webapp/features/analytics/dashboard/TopNChart.tsx) use the sum of the displayed event counts, so they cannot show the share of installations choosing a model.

For trends, compare the two `Rooms` events in one chart and the two `Workflow` events in another. Keep Codec comparisons within a role. For combinations such as Local Workflow with a Primary Codec EQ, filter the exported `installation_started` snapshots. Separate selection counts cannot establish which choices occurred together.

### Counting and rollout

1. Derive names exclusively from the validated, frozen start snapshot in [analytics.js](../installer-site/src/analytics.js). Use fixed mappings and the existing model allowlists. Send no custom properties on selection events. Keep the same official build, global key and privacy rules. Reject invalid snapshots as a whole.
2. Send the start and seven Two-Way or eight Three-Way selections before preflight. Reuse the first-confirmation guard across retries. A passing validation adds only `installation_validated`. Start over permits a new set on the next confirmation. Keep delivery independent and best effort so one lost event cannot block the others or interrupt installation.
3. Check the [Aptabase event allowance](https://aptabase.com/docs) before rollout. A confirmed Two-Way installation uses eight events and Three-Way uses nine. A validated installation uses nine or ten respectively.
4. Record the rollout date. Earlier installations retain their milestone snapshots only. Do not replay them. Use a range starting after rollout to reconcile selections against starts. With complete delivery, each category totals the start count except Node 2, which totals the Three-Way count. Partial delivery or a date boundary can cause discrepancies.

### Verification before rollout

- Intercept SDK calls for the example above and a Three-Way Cloud Workflow with Codec Pro, Codec EQ and Codec Pro G2 in role order, Dual Display, Cisco Rooms and C9200CX-12P. After both validate, expect two starts, 15 selections and two validations. `Node 1 · Codec EQ` and `Experience · Cisco Rooms` each count twice. Only one Node 2 row appears.
- Exercise every allowed label with synthetic fixtures. Verify all 27 names are distinct and fit Aptabase's [event name limit](https://github.com/aptabase/aptabase/blob/main/src/Features/Ingestion/EventBody.cs). Check that the full list, including low counts, is visible in an isolated dashboard before release. Keep test traffic out of production.
- Repeat the milestone acceptance checks below with the additional selection events only at first confirmation. Include a rejected selection request and verify that the remaining sends and validation still run. Confirm that no workflow details, identifiers or free text appear anywhere in the event names or properties.

## How to measure completion

Use Aptabase event counts for the same date range, time zone and selection filters. Calculate the [Installation Completion Rate](../GLOSSARY.md#installer-analytics) as **100 × installation_validated / installation_started**. Show both counts and report the rate as unavailable when there are no starts. For example, 40 starts and 34 passes give 85%. The six-event difference cannot tell us how many installations failed.

Use the Aptabase dashboard or [CSV export](https://aptabase.com/docs) to compare Cloud and Local or filter by any selection below. Count each event on its own date. A late pass can fall into the next period, and blocked or lost requests can affect either count. Short periods can exceed 100%. Show the observed counts without capping the rate or treating unmatched starts as failures.

## Current milestone event contract

| Event | Send once when | Exclude |
| --- | --- | --- |
| `installation_started` | The technician first confirms **Begin Deployment**, before preflight | Browsing, choosing a workflow, opening Deployment, cancelling confirmation and retrying |
| `installation_validated` | The first completed Deployment Validation sample passes all required automated checks, including the switch | Startup alone, partial readings, warnings, repeated passes, opening Deployment Summary, PDF export and Finish |

Capture the following selections once at the start. Send that same snapshot on both events so each can be filtered independently. Use only the final choice if the technician switches workflows before sign-in.

| Custom property | Allowed selection |
| --- | --- |
| `room_count` | Number `2` or `3` |
| `primary_codec`, `node_1_codec`, `node_2_codec` | One [selected model](../installer-site/src/device.js) per role from `Codec EQ`, `Codec Pro` and `Codec Pro G2`, constrained by Software Experience. Omit `node_2_codec` for Two-Way. |
| `screen_configuration` | `single` or `dual` for the shared display selection |
| `experience` | `cisco` for Cisco Rooms or `mtr` for Microsoft Teams Rooms. These values describe installer selections only. |
| `switch_model` | Exact Catalyst model from [supportedSwitches](../installer-site/src/prerequisites.js) for the selected topology |
| `workflow` | `cloud` or `local` from the chosen workflow, independent of registration |

Build this flat record from individual picker values. Reject missing or invalid selections without affecting installation. Never pass a room, device, account, deployment, validation or report object to analytics. Keep all identifiers, credentials, addresses, free text, workflow steps, outcomes of individual checks, errors, logs and durations out of event names and custom properties. Only the two milestones carry the snapshot. Do not add an installation ID or persistent storage.

## Official build configuration

Use the single GitHub Actions repository secret `APTABASE_EU` for all installations worldwide. The [Aptabase App Key](https://aptabase.com/docs) determines the ingestion endpoint. The technician's location, browser locale and installation region have no effect on collection or key selection.

Set the GitHub Actions repository variable `INSTALLER_URL` to the exact HTTPS origin and path where the installer will run. Include the trailing slash for a directory URL and omit query parameters and fragments. The [Build official installer](../.github/workflows/build-official-installer.yml) workflow passes this as `VITE_INSTALLER_URL` and maps `VITE_APTABASE_APP_KEY: ${{ secrets.APTABASE_EU }}` only for `npm run build:official`. Run it manually on `main` in the upstream repository to create the `installer-official` artifact. It does not publish the site. The [preview build](../.github/workflows/build-installer.yml) excludes analytics.

[Vite embeds client variables in the browser bundle](https://vite.dev/guide/env-and-mode). Use only the web SDK's event ingestion key here. Keep privileged API credentials out of the bundle. Keep analytics disabled if the key is missing or invalid.

## Implementation sequence

1. Add [@aptabase/web](https://aptabase.com/for-webapps) as a bundled installer dependency and isolate it behind a small browser module. Enable it only for the official production build with a valid App Key from `import.meta.env.VITE_APTABASE_APP_KEY` and an exact match to the configured official HTTPS origin and installer path.
2. Inject the module from [main.js](../installer-site/src/main.js) into the normal installer only. Exclude localhost, forks, previews, simulator, qualification, tests and the Webex callback. Initialize on the first eligible start. Isolate import, initialization and delivery failures. Never await analytics in the installation path, queue events for later delivery or change the result shown to the technician.
3. In [workflow.js](../installer-site/src/workflow.js), create in-memory tracking state per fresh installation. Capture the snapshot in `beginDeployment()` on the first accepted attempt before loading macros. Keep it across Retry Deployment and the transition to Post Deployment. Clear it on exit, Start over or page teardown. Guard callbacks against a previous installation finishing late.
4. In [guide.js](../installer-site/src/validation/guide.js), signal completion after a full read sets `run.sampled` and [summary(run).verified](../installer-site/src/validation/engine.js) is true. Pass no readings to the callback. Guard both milestones before sending to prevent duplicates on Check Again or re-render. The existing view callback reflects opening the summary, which can happen later.
5. Before release, confirm the configured URL and the `APTABASE_EU` secret mapping and inspect the [SDK request metadata](https://github.com/aptabase/aptabase-js/blob/main/packages/shared.ts). Keep disclosure in documentation with no installer control. No Pages deployment, macro, Codec, Catalyst or authentication changes are part of this plan.

Use installer state for counting. The [web SDK session](https://github.com/aptabase/aptabase-js/blob/main/packages/web/src/index.ts) can expire during a long installation or span multiple installations. Although the [recovery decision](adr/0005-resume-validation-without-redeployment.md) describes resuming validation, the current installer ends the workflow on page teardown. Keep an uncompleted start in the count. Automated checks alone cannot confirm physical Combine and Split behavior.

## Acceptance checks

Use an injected recorder and intercepted requests with synthetic data. Run the installer test suite and production build. Keep test traffic out of Aptabase.

| Scenario | Expected observation |
| --- | --- |
| Configure a room, change workflow, cancel Begin Deployment | No events. After confirmation only the final workflow appears. |
| Two-Way mixed models and Three-Way with Node 2, both screen choices and available experiences | Only allowed keys and values on both milestones. Compare the complete payloads and selection names with expected fixtures, including omission of Node 2 for Two-Way. |
| Preflight fails, Retry Deployment succeeds, first checks fail, Check Again passes | One start, one set of selections and one validation. Repeated reads, export and Finish add nothing. |
| Startup succeeds but switch verification remains outstanding, or the page closes early | One start and its selection events. No validation, failure or abandonment event. |
| Start over and complete a new installation in the same tab | A fresh pair of milestones and one set of selection events for the new installation. Late callbacks from the prior run have no effect. |
| Official build with a synthetic EU App Key and browser locales from multiple regions | All events use the same key and target the Aptabase EU endpoint in every region. |
| Missing or malformed App Key, nonofficial URL, preview, localhost, simulator, qualification or OAuth callback | No analytics requests. |
| SDK import fails, request hangs, or Aptabase is blocked | Installation, recovery, validation and export still work. |

Inspect requests for unexpected properties, sensitive headers and URL data. Before release, exercise both workflows against actual Two-Way and Three-Way equipment with analytics delivery intercepted. Verify that Cloud Workflow continues to use Webex exclusively for all device operations, Local Workflow maintains direct Codec sessions, and the same automated checks pass with analytics blocked. Record physical Combine and Split tests separately in the [device verification record](native-libraries/verification.md).
