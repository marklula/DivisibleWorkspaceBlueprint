# Use native RoomOS libraries for the Divisible Workspace Blueprint

Keep one active Blueprint entry per codec, `DWS_Core` on the Primary and `DWS_Node` on each Node. Move Primary operations into inactive ES modules so maintainers can inspect each deployed library in the RoomOS Macro Editor without a build step. Keep [workspace coordination on the Primary](0001-primary-owned-coordination.md) and keep the Node runtime self-contained apart from its generated state.

## Consequences

The web installer needs to verify a complete set of dependencies. Extend [single-revision deployment](0008-deploy-one-revision-of-main.md) from the current four source files to a versioned manifest and all its runtime sources. Each extra library adds a save and a readback. Preserving [inactive staging](0002-web-installer-stages-primary-before-activation.md) and [Node-first startup](0003-web-installer-deploys-node-codecs-directly.md) keeps incomplete packages from starting.

The [migration tracker](../native-libraries/README.md) records implementation status. This decision describes the target architecture.
