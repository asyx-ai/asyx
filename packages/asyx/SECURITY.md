# Security Policy

Last updated: 2026-11-25

## Reporting a Vulnerability

- Email security@asyx.ai with detailed findings; include reproduction steps and affected environments.
- Do **not** open public GitHub/npm issues for security-sensitive reports.
- We acknowledge submissions within 2 business days and coordinate remediation timelines privately.

## Supported Builds

- The Asyx CLI is in public beta. Only the latest published npm package receives security updates.
- Create an account at https://www.asyx.ai/register (email + magic link; no invite code). Each device gets its own hostname, chosen at `asyx setup`.

## Device-Bound Credentials

- `asyx setup` issues a unique device certificate, stored under `~/.asyx/certs/<clientId>/`. The private key is generated on the machine and never leaves it.
- On a Mac with a Secure Enclave, `asyx setup` makes the device key in that chip; `~/.asyx/certs/<clientId>/` keeps only a reference to it (`enclave-key.ref`, readable by its owner only), and every connection made with it goes through the `asyx-keys` helper. Where the chip is missing or fails, and on Windows and Linux, the key is kept in a file. **What it does not stop.** A bad program that runs as the same user on that Mac can ask the chip to sign while it is there. It can use a key on that Mac, but it cannot take it away. For the same reason it does not keep two agents on one Mac apart from each other. Asking for Touch ID at each use would stop it, but then no agent or tunnel could work unattended.
- Agents' keys are kept the same way: on a Mac with a Secure Enclave, `asyx agent create` makes each agent's key in the chip, and `~/.asyx/agents/<agentId>/` keeps only its reference (`enclave-key.ref`, readable by its owner only). **Agents on one Mac are not kept apart.** In this first release, a program that runs as the same user on that Mac can ask the key helper to sign with any agent's key kept there, so one agent could use another agent's key while it runs on that Mac. No agent can take any key away. Keeping agents apart is a later step.
- A device is added only after a signed-in person presses **Approve** on www.asyx.ai and enters the short code printed in the terminal that started the setup. Never approve a setup link someone else sent you.
- Re-running `asyx setup` on the same machine keeps its device id and renews its certificate.
- Certificates cannot be reused on other machines; copying the directory fails policy checks. Re-run `asyx setup` on each host instead.
- Remove local material by deleting the cert directory (`rm -rf ~/.asyx/certs/<clientId>`). The next setup reinstates access.

## Hardware Fingerprint Privacy

- The CLI derives a minimal hardware fingerprint using the `hw-fingerprint` library and a curated list of non-sensitive attributes.
- Fingerprint data is hashed locally with SHA-256 and a public salt tied to the client ID; raw hardware fields never leave the device.
- If fingerprint collection fails, the CLI falls back to `fph: "unavailable"` and prompts the user to re-run setup.

## Releases and Upgrades

- Each release of the CLI and each channel file is signed by Asyx with a hardware key. Installed with the install script, `asyx upgrade` and the daily check take a version only when its signature passes with the public keys built into the CLI. Installed with npm, they check the channel file's signature the same way, and npm downloads the package and checks it against the npm registry.
- The install script checks its download against the SHA-256 written in the script.
- `ASYX_NO_UPGRADES=1` blocks every upgrade on a computer; `asyx upgrade --auto off` or `ASYX_AUTO_UPGRADE=off` stops upgrades by themselves.

## Auth & Tunnel Lifecycle

- Browser-based registration uses passwordless magic links. Future releases will extend this model to downstream tunnel access through Asyx QuickPass.
- Tunnel sessions rely on automatically refreshed JWTs delivered over the Asyx messaging queue. The CLI stops attempting reconnects after bounded retries to avoid uncontrolled traffic bursts.
- Heartbeats are rate-governed server side and cannot be tuned or disabled via CLI flags.

## Disclosure Guidelines

- Allow the Asyx security team reasonable time to triage before sharing details.
- Avoid exploiting issues beyond minimally necessary proof-of-concept steps.
- Coordinate public communication with the Asyx team once a fix is available.

Thank you for helping us keep the Asyx platform secure.
