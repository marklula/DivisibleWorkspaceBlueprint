# Primary-Owned Coordination

The Primary codec owns the authoritative Divisible Workspace state and coordinates Nodes by changing the Link-Local Switch VLANs, sending cross-codec commands, and persisting reboot state. This keeps user control, switch mutation, and combined-room recovery in one place while Nodes remain responsible for local camera, audio, display, standby, and Navigator behavior; changes to this ownership boundary require coordinated changes across `DWS_Core.js`, `DWS_Node.js`, generated state, switch templates, and the installation workflow.
