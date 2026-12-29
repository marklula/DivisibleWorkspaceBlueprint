# Web Installer Stages the Primary Before Activation

The web installer stages the Primary Codec first, then stages all required Nodes. Primary staging applies and verifies settings, saved configuration, initial Split state, and inactive runtime macros directly. Every codec passes staging before activation begins, and the Primary starts after all required Nodes pass [startup verification](0003-web-installer-deploys-node-codecs-directly.md).

The installer verifies Primary startup using only the fresh `DWS: Starting up as Primary Node.` and `DWS: Initialization complete.` log entries from the current start. The startup window allows for the runtime's delay after a codec reboot.

The installer uses its single codec credential pair for both Local Sign-In and the Primary runtime's connections to the Nodes. It uses the successful Switch Validation result for the current installation and supplies the Catalyst credentials from that step to the Primary runtime. Unsuccessful local control-system registration on the Primary produces a warning.

The first release covers new installations.
