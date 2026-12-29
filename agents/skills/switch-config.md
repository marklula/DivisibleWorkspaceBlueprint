---
name: dws-switch-config
description: Use for Catalyst 9K ciscortr.cfg files, VLAN assignments, RESTCONF, switch port maps, or wiring changes in the Divisible Workspace Blueprint.
---

# Divisible Workspace Catalyst Configurations

These files are bootstrapped from a FAT32 USB key as `ciscortr.cfg`, then completed and persisted by the Primary macro over RESTCONF. A config is valid only when its physical port grouping, VLANs, uplinks, and macro port map agree.

## Supported layout

- Two-Way: VLAN 100 is Primary; VLAN 200 is Node 1.
- Three-Way: VLAN 100 is Primary; VLAN 200 is Node 1; VLAN 300 is Node 2.
- The C9K-8P layout is Two-Way only. C9K-12P supports Two-Way and Three-Way. C9K-24P layouts use the 24-port map.
- The switch management address is the link-local `169.254.1.254/24` on VLAN 100. RESTCONF is enabled because the Primary macro uses it to move Node access ports between their home VLAN and the Primary VLAN.

The executable port map in `macros/DWS_Core.js` is authoritative:

| Switch type | Two-Way movable ports | Three-Way Node 1 | Three-Way Node 2 |
|---|---|---|---|
| `C9K-8P` | 5-7 | not applicable | not applicable |
| `C9K-12P` | 7-11 | 5-7 | 9-11 |
| `C9K-24P` | 13-23 | 9-15 | 17-23 |

Primary/accessory ports remain in VLAN 100. Do not infer port numbering from a chassis photograph; verify the exact model file, wiring diagram, and macro map together.

## Required invariants

Preserve the model-specific provision statement, the access-port VLAN groups, PortFast behavior, the `Vlan100` management address, RESTCONF, and SSH transport. Keep uplink and codec-facing connections consistent with the matching diagram under `wire-diagrams/`.

When editing a template:

1. Confirm whether the change is Two-Way or Three-Way and which switch family it targets.
2. Compare the access-port ranges with the appropriate `DWS_SWITCH_PORTS` entry.
3. Check that every expected port is present once, has the intended VLAN, and is not accidentally assigned to a Node 2 group in a Two-Way file.
4. Check the management, RESTCONF, HTTP(S), SSH, and user configuration against the deployment guide.
5. Inspect the matching wiring image and `README.md` support table.

Completion means the config, macro port map, README matrix, and wiring diagram tell the same story, with any hardware-test need stated explicitly.

## Security boundary

Current templates contain bootstrap credentials, type-0 passwords, and HTTP/HTTPS management settings for the documented isolated link-local network. Treat these as existing compatibility and security risks. Never copy their values into new agent files, logs, examples, or comments; do not rotate or remove them in a narrow port-map change without a documented migration plan and device validation.

## Verification

There is no repository Cisco IOS XE parser. Use focused textual checks and review the complete diff. For a behavioral change, validate on the actual switch: USB bootstrap, RESTCONF reachability, VLAN swap, save-to-startup behavior, and recovery after Primary reboot. Do not claim a switch config was tested from static inspection alone.
