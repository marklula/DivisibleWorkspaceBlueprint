# Divisible Workspace Blueprint · Simulator progress

Open the [Post Deployment Simulator](http://localhost:5180/simulator/validation.html) on the [local development server](../../installer-site/README.md#run-locally). Use synthetic inputs only. The simulator never authenticates to a real Codec or organization. Its results cannot qualify a release.

## Installer preview

**Open installer preview** runs Deployment preflight, captures reviewed equipment and startup evidence, and uses the installer’s [guided checks](../../installer-site/src/validation/guide.js). Both [Local](http://localhost:5180/simulator/validation.html?installer=Local) and [Cloud](http://localhost:5180/simulator/validation.html?installer=Cloud) use synthetic device responses. The selectable equipment on the simulator home page applies to the preview. The shortcuts below use default equipment and replay earlier checks.

| Try a step | What to inspect |
| --- | --- |
| [Presenter Track](http://localhost:5180/simulator/validation.html?installer=Local&phase=track) | Remove setup, restore readings and enter or leave the trigger zone. A lost camera or changed input invalidates the walk test. |
| [Combine Node 2](http://localhost:5180/simulator/validation.html?installer=Local&rooms=3&phase=N2) | Choose **Simulate Navigator action**. Node 1 stays in Split. Use **Monitor transition** to poll without commanding a transition. |
| [Test call](http://localhost:5180/simulator/validation.html?installer=Cloud&phase=call) · [Room audio](http://localhost:5180/simulator/validation.html?installer=Local&phase=audio) · [Fixed views](http://localhost:5180/simulator/validation.html?installer=Cloud&phase=video) · [Sharing](http://localhost:5180/simulator/validation.html?installer=Cloud&phase=send) | Test a dropped call, change simulated delay or confirm observed results. Confirmations in a preview are synthetic. |
| [Recovery](http://localhost:5180/simulator/validation.html?installer=Cloud&phase=recovery) | Inspect the missing microphone. Save and Exit. Resume the matching preview and simulate sign-in. Restore readings to continue. |
| [Final Split](http://localhost:5180/simulator/validation.html?installer=Local&rooms=3&phase=SALL) · [Report and Finish](http://localhost:5180/simulator/validation.html?installer=Cloud&phase=report) | Verify restoration, review results, export or decline the PDF and confirm Finish. If the last sample expires, use **Check Again**. |

Saved previews appear on the simulator home page. Records are separate by installation, workflow and environment. Web Locks protect browser storage against stale writes. Seven days of inactivity expire a record. Reports and sign-in fields remain outside recovery.

## Walkthrough controls

- **Deploy and begin** runs the installer’s Deployment logic against fixtures and opens readiness. Confirm observed behavior or record a failure. **Simulate this step** supplies the scripted Navigator action and outstanding technician observations. It leaves failed confirmations for the operator to correct.
- **Try** starts the selected phase after a scripted run through earlier steps. Choose **Recovery** to inspect a missing microphone, restore readings and check again. **Replay a complete cycle** includes all simulated technician confirmations and opens the summary.
- For the long path, open the [Deployment Simulator](http://localhost:5180/simulator/), choose a fixture and complete Local Workflow with the displayed test inputs. **Continue** after verified startup opens the installer preview in place. Resume saved previews from the Post Deployment Simulator.
- Use the progress rail to preview any section. **Repeat from this step** resets the simulated room to the preceding scenario. **Check Again** only samples the current room. **Save and Exit** retains one simulated run in this browser for seven days of inactivity. Resume uses a simulated sign-in. Report preparation fields are temporary.
- The summary and PDF use current evidence. The simulation label applies to both outcomes. Finish requires current verification and report export or explicit decline.

## Coverage by phase

This table tracks implementation boundaries. The [delivery plan](delivery.md) and [test plan](test-plan.md) still govern acceptance.

| Phase | Workable now | Still open |
| --- | --- | --- |
| 1 · PD-01–05 | [Read qualification](qualification.md), one runtime revision per download and retry, validation rules, Local and mock Webex fixture deployment | Qualify actual devices, runtime revision, permissions and relay paths. The shared readers and relay policy have fixture coverage only. |
| 2 · PD-06–07 | Per-room equipment review, Controller and scheduler selection, Node configuration, reviewed simulator handoff | Validate credential release and reconnect against real sessions |
| 3 · PD-08–11 | [Simulated Primary controls](../../installer-site/simulator/room-controls.js), scoped inputs, fixed views, call reset, targeted transitions | Actual Primary and Node runtime implementation and testing. The fixtures do not execute RoomOS JavaScript. |
| 4 · PD-12–13 | Readiness, identity and runtime faults, simulated disconnection and sign-in | Authenticated real session expiry and reconnection |
| 5 · PD-14 | Presenter Track setup failure, recheck and walk test | Model-specific hardware steps, live connector and detection events |
| 6 · PD-15 | Two-Way and Three-Way sequences, distinct Split returns, migration, isolation, restoration and fault injection | Real pairing, movement, routing and timing |
| 7 · PD-16–18 | Manual call actions, workspace coverage, microphone combinations, delay, cameras, displays and sharing | Physical and far-end observations |
| 8 · PD-19–20 | Independent retry, simulated recovery, interrupted calls, saved progress, expiry and stale-writer detection | Live identity and access tests of browser recovery |
| 9 · PD-21–23 | Summary, standalone simulated PDF, incomplete export and confirmed Finish | Physical handoff and release-specific review |
| 10 · PD-24 | Offline regression combinations | All [hardware runs](test-plan.md#hardware-acceptance) and final guide reconciliation |

The regular installer and the simulator run the automated checks for both workflows and both topologies. Live runs compare the installed files and connected equipment with the reviewed deployment. The simulator supplies synthetic evidence. Camera and speaker routing, independent audio and video restoration and display pictures require physical inspection. Only the simulator can supply simulated confirmations.

Use the [web installer plan tests](../../installer-site/test/plan.test.js) to check generated Node assignments before hardware acceptance. There is no support change for Teams, alternative hardware or minimum RoomOS builds.

## Regression checks

Run `node --test` in [installer-site](../../installer-site). [Validation tests](../../installer-site/test/validation.test.js) replay both experiences and topologies over both fixture deployment paths. The [installer integration tests](../../installer-site/test/installer-validation.test.js) run all eight combinations through the production readers with synthetic transport responses. [Qualification tests](../../installer-site/test/qualification.test.js) separately exercise raw Local and mocked Webex read contracts. Test the local Pages build without publishing. The walkthrough is development-only.
