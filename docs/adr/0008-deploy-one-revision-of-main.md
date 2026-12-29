# Deploy one revision of main

The web installer resolves main once at the start of Deployment and fetches all four runtime files at that revision. Independent downloads from a moving branch could mix incompatible Primary and Node behavior and leave the technician unable to identify what was installed. Pinning one revision preserves the existing release source while giving preflight, staging, recovery, and reporting the same reference.
