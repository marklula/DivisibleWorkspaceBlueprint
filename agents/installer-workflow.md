# Divisible Workspace Blueprint installer workflow

This reference captures the installer workflow supplied with the pull request context. Check the working branch for the installer before running commands. Use the [glossary](../GLOSSARY.md) for installer stage names and the selected release's documentation for compatibility claims.

## Workspace and tickets

- Keep agent guidance and collaboration files in the workspace designated for the task. When a separate proxy workspace is designated, keep local installer tickets and staging files there. Use the actual project checkout for authorized repository changes.
- Keep ticket drafts under `.scratch/<feature>/drafts/` and approved tickets under `.scratch/<feature>/issues/`, with one Markdown file per approved ticket. Keep these files local to the designated collaboration workspace.
- Obtain explicit approval before publishing the installer or changing a deployed site.

## Installer development

- Keep GitHub Pages installer application files under `installer-site/`. Once the working branch contains the installer, run `npm run dev` from that directory and test it at `http://localhost:5180`. Use another port on request.
- Use the GitHub Pages installer workflow on localhost. For Local Sign-In testing, use the actual Codec addresses and the form described in the [installer README](../installer-site/README.md#run-locally).
- Prepare future Pages changes for a pull request to the main repository. Create a Pages deployment workflow only on explicit request.

## Installer validation

- Use Webex cloud APIs exclusively for all Cloud Workflow actions, including account verification. Never require local Codec connectivity from the installer or fall back to direct Codec connections at any stage. Keep Cloud Workflow changes separate from Local Workflow, which establishes direct Codec sessions during Local Sign-In.
- In Local accounts, allow Continue after Add Common Account succeeds or Use Existing Account confirms a connection to every selected Codec using the supplied credentials. Account discovery alone is insufficient. Webex directs the Primary to check each Node and Node 1 to check the Primary. Require successful authenticated reads matching the selected serial numbers. Keep Continue blocked if Webex cannot provide the results.
- The installer reads Catalyst RESTCONF through the Primary Codec's HTTP client. On localhost, Local Workflow saves the Catalyst configuration during Switch Validation and Cloud Workflow saves during Deployment preflight through Webex. Cloud Deployment checks the selected devices and required Webex commands before Codec writes. Verify installer results against observed Codec settings, switch configuration, and deployment evidence.
