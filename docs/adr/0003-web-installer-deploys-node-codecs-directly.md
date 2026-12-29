# Web Installer Deploys Node Codecs Directly

The web installer deploys Node Codecs directly for Cisco Rooms Experience and Microsoft Teams Rooms Experience. Before writing any macros, it verifies the required baseline settings on every Node and checks [xStatus SystemUnit PrimaryPlatformExperience](https://roomos.cisco.com/xapi/Status.SystemUnit.PrimaryPlatformExperience) against the selected Software Experience. It loads `DWS_Node` from `main`, generates each Node's `DWS_State` in Split, and verifies both files are saved and inactive on every required Node before activating any Node.

The installer activates only `DWS_Node`, restarts the macro runtime, and verifies Node 1 before activating Node 2 in a Three-Way installation. It gives each Node a short window after restart to report fresh `DWS: Starting up as Node.` and `DWS: Split State detected. Re-applying standard configuration.` log entries. Both entries confirm startup in Split before the installer proceeds.

A failure ends the run. In the same installer session, the operator can start again at the beginning of Deployment, and the installer checks and stages every required Node again so the workspace is deployed as a whole. The installer can replace an active Blueprint runtime on a Node when it can link that runtime to the failed run in the current session.
