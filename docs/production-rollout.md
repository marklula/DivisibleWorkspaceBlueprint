# Divisible Workspace Blueprint 1.0.0 production rollout

This is the implementation plan. Keep it in development. Check off each step only after recording its result. The repository owner handles every push, including tags. Publishing the installer requires a separate manual action after PR approval and merge.

| Purpose | Location | History |
|---|---|---|
| Local archive | `codex` in the current checkout | Preserve the existing commits locally |
| Ongoing development | [marklula/DivisibleWorkspaceBlueprint](https://github.com/marklula/DivisibleWorkspaceBlueprint), `latest` | One new root commit, then normal development commits |
| Fork mirror | `marklula:main` | Fast-forward from upstream only |
| Release candidate | `marklula:release/1.0.0` | Start at current upstream `main` and apply the approved production files |
| Production | [DevicesCoe/DivisibleWorkspaceBlueprint](https://github.com/DevicesCoe/DivisibleWorkspaceBlueprint), `main` | Reviewed PR, permanent tag `1.0.0` and GitHub Release |
| Installer | [Launch Web Installer](https://devicescoe.github.io/DivisibleWorkspaceBlueprint/) | Publish the build from the approved upstream commit |

The [local manifest](../macros/manifest.json) and [root README](../README.md) define the release. Accept all options they support as validated for rollout. Physical qualification is outside the release gates. Preserve the installer's per-installation safety checks and report actual test results separately.

### Owner push checklist

Use each command only at the corresponding checkpoint below. First verify with `git remote -v` that `origin` is the fork and `upstream` is DevicesCoe. Stop if a remote has advanced. Keep the archive, development history and unrelated tags out of production.

| Checkpoint | Owner command |
|---|---|
| 1. Reviewed snapshot | `git push --set-upstream origin latest` |
| 2. Tested development revision | `git push origin latest` |
| 3. Reviewed release candidate | `git push --set-upstream origin release/1.0.0` |
| 4. Verified deployment and matching local tag | `git push upstream refs/tags/1.0.0` |

## 1. Create the clean development baseline

Local baseline prepared from `codex` at `644c0c9`, including the collapsible Vidcast banner. Both remote tips matched `e0d3cf6`. The repository owner confirmed public distribution clearance for both updated guides. The Pro G2 Two-Way BOM carries a confidentiality marking and matches the upstream file. All 19 switch templates use credential statements already present upstream.

The isolated export yielded 292 files. Verification confirmed one root commit, no shared history with `codex`, preserved local memory and settings, and the fork as the default push target. All 665 installer tests and the hosted package check passed. The local installer returned HTTP 200.

- [x] Recheck both remote tips, local branches, index, tracked changes and untracked files. At planning time both remote `main` branches pointed to `e0d3cf6`. The local application baseline was `e3d8803`, including the Webex permission scopes. Record the exact snapshot revision and review any newer changes. Preserve the original checkout and pending changes until the new tree has been compared.
- [x] Confirm the two updated customer guides are cleared for public distribution. Both carry Cisco Confidential markings. Review the public snapshot for personal data, lab records, embedded credentials and switch template defaults. Resolve any disclosure issue before the first push to the public fork.
- [x] Prepare the snapshot in an isolated directory from reviewed files. Honor the pending deletions of `CloudInstallationGuide.pdf` and `PremiseInstallationGuide.pdf`. Keep the simulator, tests, qualification tools, reusable agent guidance, engineering documents and this plan. Exclude `agents/memory/`, scratch files, real environment files, local settings, device data, captures, generated output, dependencies and macOS metadata. Add root ignore rules and check references to excluded files.
- [x] Create `latest` as an orphan branch with the commit message `Initialize Divisible Workspace Blueprint 1.0.0 development baseline`. Verify one commit, zero parents, no shared ancestry with `codex`, and a file-by-file diff containing only approved exclusions and additions. Never merge the local archive into the fork.
- [x] Rename the existing DevicesCoe remote to `upstream` and add the marklula fork as `origin`. Set the default push remote to `origin`. Make `latest` active in the development workspace after preserving local files. Verify the local installer still runs.
- [x] **Owner push 1** — the fork's `latest` matched the local root commit `0a85ff7` and was the default branch. Local tracking points to `origin/latest`.
- [x] The fork's Pages settings showed GitHub Pages disabled with no source branch selected.

## 2. Prepare the installer on latest

Make the following changes in small, testable commits. Keep behavior shared between the development and production builds wherever possible.

| Work | Implementation and acceptance |
|---|---|
| Production build | Split the build inputs out of `installer-site/server/local-installer.mjs` and `server/webex-local.mjs`. Vite needs the package digest and the separate `DWS_Validation.js` template. Give the official build a configuration that works with the local server, qualification and simulator directories absent. Keep localhost tools working in development. |
| Runtime source | Inject the full upstream build SHA into the official build. In `src/macro-source.js`, fetch the manifest and all 13 listed sources from `DevicesCoe/DivisibleWorkspaceBlueprint` at that SHA. Preserve digest checks, immutable retries and version reporting. Reject missing or mismatched files before writes. Test a moving `main` and a stale open tab. Keep local loading independent. |
| Software eligibility | Align Local and Cloud checks, preflight and messages with RoomOS 27.1.1 and IOS XE 17.15. Replace the 27.1 and 11.31 checks in `src/device.js`. Test below, at and above each minimum, including unparseable and incomplete versions. Use Webex evidence for Cloud checks. |
| Room choices | Preserve Two-Way and Three-Way, with 8-port switches limited to Two-Way. Keep Cisco Rooms on EQ, Pro and Pro G2, Microsoft Teams Rooms on Pro G2, and Zoom Signed In as a wiring option only. Require AV Integrator on Primary EQ. Verify Pro G1 diagram selection and report URLs, including the shared G2 Teams and Zoom diagrams. |
| Public references | Add **Launch Web Installer** near the top of the README. Correct the four BOM and two guide links pointing to `DevicesCoe/DivisibleWorkspace`. Check the rendered README, Resources, reports and downloads against upstream `main`. Bundle wiring and switch inputs from the same approved checkout. Flag any missing path, wrong case, undefined filename, development URL or fork dependency. Preserve license notices, the permission scopes and analytics disclosure. |

### Local verification

The installer changes through `7f3a080` passed 672 Node tests, both hosted package checks and syntax checks for all 14 macro files. The checks covered software minimums, wiring selection, missing or changed runtime files and retries after upstream changes. Both preview and official builds succeeded using Node 24 and existing dependencies. Repeat with a clean `npm ci` in Phase 4.

The isolated official build used test settings and omitted the development server, simulator and qualification entry point. It contained 19 Catalyst configurations, 42 wiring PDFs and the license. The browser preview under `/DivisibleWorkspaceBlueprint/` rendered the launch link, both upstream guide links and 49 wiring links for 42 distinct PDFs. **Start installation** opened Room Architecture. The public launch destination awaits publication.

Webex and analytics checks used simulated sign-in, mocked Webex responses and intercepted SDK requests. No live accounts, rooms or analytics data were changed. Verify live sign-in and read-only discovery after deployment.

### Production service configuration

- [x] The owner confirmed an existing production Webex integration is ready for reuse.
- [x] Set and verified the upstream Actions variable `INSTALLER_URL` as `https://devicescoe.github.io/DivisibleWorkspaceBlueprint/`. Upstream Pages remains disabled pending publication.
- [x] Verified that [Divisible Workspace Blueprint Installer](https://developer.webex.com/my-apps/divisible-workspace-blueprint-installer-cisco) includes all six requested scopes and the exact Pages redirect in `INSTALLER_URL`. GitHub confirmed the upstream `WEBEX_CLIENT_ID` update using this integration's public Client ID. The separate **DWS Installer** registration was unchanged.
- [x] Confirmed the upstream repository secret `APTABASE_EU` exists. Its value remains unchanged.
- [ ] Verify Cloud Workflow access for the intended Webex organizations. The Webex portal distinguishes organization access from [public App Hub distribution](https://developer.webex.com/app-hub/docs/app-hub-submission-process). Publishing the Pages site alone does not verify external access.
- [x] Update `src/webex/oauth.js` so sign-in and callback both use the approved address, including the project path. Verify state, popup origin, denial, expiry, logout and direct browser access to Webex. Keep Cloud Workflow exclusively on Webex APIs, including account verification. Never fall back to direct Codec access. Local Workflow retains direct sign-in. Pages performs read-only Switch Validation.
- [x] The owner confirmed privacy approval for the planned production events. Tests covered the official URL and build, event counts, retry deduplication, exclusions and continued operation when requests fail. See the [analytics plan](installer-analytics.md).
- [ ] Verify that `APTABASE_EU` contains the approved browser App Key during the [official build](../installer-site/README.md#production-service-configuration). Exclude client secrets, tokens and administrative keys.

## 3. Automate the production file selection

Create a development-only release script with a dry run. Read the version from the manifest, check the installer version, and record the clean `latest` SHA and fetched upstream base. Use a fresh worktree based on `upstream/main`. Copy approved files from the recorded development revision without merging `latest`. Review unexpected upstream changes before replacing or deleting anything.

| Include on production main | Selection for 1.0.0 |
|---|---|
| Root | `README.md`, `LICENSE.txt`, cleared `AdministratorGuide.pdf` and `EndUserGuide.pdf` |
| Runtime | `macros/manifest.json`, its 13 source files and `macros/DWS_Validation.js`. Generate `DWS_Config` and `DWS_State` only during installation. |
| Installer | Entry HTML, required source modules, assets, vendor notices, production build configuration and helpers, package metadata and lockfile. Include only production scripts and instructions. |
| Deployment resources | Four BOM spreadsheets and disclaimer, 19 Catalyst templates, 42 wiring PDFs, 42 connection CSVs and their README |
| Automation | Production build checks and manually triggered Pages workflow under `.github/workflows/` |

- [x] Explicitly retire `macros/DWS_Setup.js`, `macros/DWS_Wizard.js`, both legacy installation guides and `Divisible Workspaces Blueprint.pdf`. Verify the upstream Codec Pro audio configuration fix remains in the installer's deployment plan.
- [x] Exclude development tooling, tests, fixtures, simulation, qualification, localhost middleware, preview workflows, agent files, glossary, internal documentation, this release script and generated builds. Keep production validation code. Check all imports, package scripts and links after filtering.
- [x] Reject unknown files, symlinks, missing dependencies and accidental deletions. Produce a local review report with source and base SHAs, paths, hashes, additions, removals and test results. Repeating the export with the same inputs must produce the same Git tree.

### Run the export

From a clean `latest` checkout with Node.js 24 and npm on the path, run `node installer-site/release/export.mjs --dry-run`. The [exporter](../installer-site/release/export.mjs) fetches upstream, checks the reviewed base and populates a temporary detached worktree from committed files. It substitutes the production installer guide and Vite configuration and limits package scripts to release checks and builds.

Review the JSON report in `.scratch/production/`, including every modification and removal. Run `node installer-site/release/export.mjs --create <source> <base> <tree>` with the three full hashes from that dry run. This repeats the checks and creates a local `release/1.0.0` branch with a single commit on upstream main. It leaves `latest` checked out and refuses to overwrite an existing release branch. If upstream advances, inspect its changes before updating the reviewed base. Keep the report local.

### Phase 3 verification

Two dry runs of `5f5d701` against `e0d3cf6` produced tree `e83fdcaf4b8123666b6f59ea0276e3f25052d762` with 186 files. The diff added 152, modified eight, removed five and retained 26 unchanged. The production inventory includes the PR build check and the manual official artifact workflow. Pages deployment remains in Phase 5.

All 676 development tests, both hosted package checks, 14 macro syntax checks and the preview build passed. Each fresh export installed the locked dependencies, verified the runtime and links, checked Primary audio routing for both topologies on all three Codec families and built both the PR and official configurations with production services isolated. Vite reported large chunks. The upstream diff reported 4,804 whitespace warnings across 23 files, including CRLF line endings. Every flagged file matched its reviewed Git blob at `165ca17`. Preserve those bytes and review any new warning.

## 4. Test the candidate and prepare the PR

| Check | Required evidence |
|---|---|
| Development | Node 24, `npm ci`, `npm test`, `node scripts/check-hosted-package.mjs`, `npm run build:pages` and `npm run build:official` from `installer-site/`. Syntax-check every macro. Verify `http://localhost:5180/`. |
| Installation simulation | Exercise both topologies and both workflows, supported experiences, failed checks, interrupted staging and retries. Stage the Primary first, verify all Codecs before activation and start Node 1, Node 2 when present, then the Primary. Check post-deployment validation and report links. |
| Filtered release | Install dependencies and build independently from the exported tree. Test the package pairing from the development harness using the candidate's actual inputs. Serve the artifact under `/DivisibleWorkspaceBlueprint/` with test configuration and mocked upstream responses. Check deep assets, downloads, browser console, OAuth and analytics isolation. |
| Publication boundary | Compare the final tree against the inventory, inspect `dist/` for development content and secrets, check license inclusion and run `git diff --check` against the upstream base. Record the candidate tree hash. |

- [ ] **Owner push 2** — push the reviewed development commits to `origin/latest`. Confirm the remote revision matches the export input.
- [ ] **Owner push 3** — push only the reviewed candidate branch to `origin/release/1.0.0`. Open **Release Divisible Workspace Blueprint 1.0.0** from that branch into `DevicesCoe:main`. Include the support matrix, fresh-install scope, retired files, configuration requirements, checks, migration impact and rollback steps.
- [ ] Run automatic build and inventory checks without production credentials on PR changes. For the first PR, also retain the independent local results. If upstream changes, regenerate against the new base and repeat review. Require the merged tree to match the approved candidate before publishing.

## 5. Publish and verify

1. Configure [GitHub Pages with GitHub Actions](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages) in DevicesCoe. Extend the existing official artifact workflow. Restrict manual deployment to the upstream repository and `refs/heads/main`. Serialize deployments, pin actions and isolate production settings from fork and PR jobs.
2. After approval and merge, record the full merged SHA. Manually dispatch the workflow for that SHA and stop if the selected revision differs. Build once, verify the package and upload only `installer-site/dist/` as the Pages artifact. The dependent deploy job uses the `github-pages` environment with `pages: write` and `id-token: write`. Keep source access read-only.
3. Smoke-test the live URL in a fresh browser. Verify the launch link, static assets, all file targets, pinned package bytes, Webex sign-in and read-only discovery, Local Sign-In entry, and analytics isolation. Avoid changing live rooms during smoke tests. Record the workflow run, artifact digest and outcome.
4. **Owner push 4** — after the smoke test passes, create an annotated `1.0.0` tag on the exact deployed upstream SHA. Verify its target before pushing it. Publish the GitHub Release with that tag, manifest version, installer URL, deployment record and release notes. Fast-forward the fork mirror through an owner-managed sync. Keep development on `latest`.

## 6. Recover or roll back

- **Before publication** — stop on a failed check. Correct the source on `latest`, regenerate the candidate and repeat the affected checks. Keep the currently served site unchanged.
- **First launch** — no prior Pages build is established. If the site is unsafe or unusable, unpublish it, withdraw the launch link and prepare a corrective PR. If the repository must also be restored, revert the release through a reviewed PR. Preserve historical tags.
- **Subsequent releases** — retain each approved artifact and its source SHA, manifest and digest. From the protected upstream workflow, select a previously verified release, verify its recorded identity, restore the matched installer and runtime references, and repeat smoke tests. If necessary, revert affected documentation and resources through a PR. Never move an existing release tag.
- **Installed rooms** — rolling back Pages affects future installations. It does not change installed Codecs or Catalyst settings. Treat recovery of an interrupted installation separately.
