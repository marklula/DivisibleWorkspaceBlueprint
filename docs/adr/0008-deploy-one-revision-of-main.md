# Deploy one revision of main

The official web installer records the upstream main commit at build time and fetches the manifest and all listed runtime files at that revision, even if main advances before Deployment. A preview resolves main once at the start of Deployment. Independent downloads from a moving branch could mix incompatible Primary and Node behavior and leave the technician unable to identify what was installed. Pinning one revision preserves the existing release source while giving preflight, staging, recovery, and reporting the same reference.
