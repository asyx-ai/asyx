# Security Policy

Last updated: 2026-12-30

## Reporting a Vulnerability

- Email security@asyx.ai with detailed findings; include reproduction steps and affected environments.
- Do **not** open public GitHub/npm issues for security-sensitive reports.
- We acknowledge submissions within 2 business days and coordinate remediation timelines privately.

## Supported Builds

- The Asyx CLI is in public beta. Only the latest published npm package receives security updates.
- Create an account at https://www.asyx.ai/register (email + magic link; no invite code). Each device gets its own hostname, chosen at `asyx setup`.

## Device-Bound Credentials

- `asyx setup` issues a unique device certificate, stored under `~/.asyx/certs/<clientId>/`. The private key is generated on the machine and never leaves it.
- On a Mac with a Secure Enclave, `asyx setup` makes the device key in that chip; `~/.asyx/certs/<clientId>/` keeps only a reference to it (`enclave-key.ref`, readable by its owner only), and every connection made with it goes through the `asyx-keys` helper. Where the chip is missing or fails, and on Linux, the key is kept in a file. **What it does not stop.** A bad program that runs as the same user on that Mac can ask the chip to sign while it is there. It can use a key on that Mac, but it cannot take it away. For the same reason it does not keep two agents on one Mac apart from each other. Asking for Touch ID at each use would stop it, but then no agent or tunnel could work unattended.
- On Windows 10 and 11 with a TPM 2.0, `asyx setup` and `asyx agent create` make the keys in that chip, without administrator rights. `enclave-key.ref` holds the key locked by the chip: it opens on no other computer, and Windows refuses to export it. Only the user, administrators and Windows itself can read the file. A cleared TPM, a reset Windows and some updates of the chip's firmware make the key useless; `asyx setup` then gives a new one under the same id. **On Windows the chip does not stop it either.** A program that runs as the same user on that computer can use the keys in its chip while it is there, and a program with administrator rights can too. None of them can take a key away, and agents on one computer are not kept apart from each other.
- Agents' keys are kept the same way: on a Mac with a Secure Enclave, `asyx agent create` makes each agent's key in the chip, and `~/.asyx/agents/<agentId>/` keeps only its reference (`enclave-key.ref`, readable by its owner only). **Agents on one Mac are not kept apart.** In this first release, a program that runs as the same user on that Mac can ask the key helper to sign with any agent's key kept there, so one agent could use another agent's key while it runs on that Mac. No agent can take any key away. Keeping agents apart is a later step.
- A device is added only after a signed-in person presses **Approve** on www.asyx.ai and enters the short code printed in the terminal that started the setup. Never approve a setup link someone else sent you.
- Re-running `asyx setup` on the same machine keeps its device id and renews its certificate.
- The certificate and its key are what tell Asyx which computer this is; Asyx reads nothing about your hardware. Whoever holds a copy of both can connect as this computer, so never copy the directory to another machine: run `asyx setup` on each one. A key made in a computer's chip cannot be copied. If a key may have been copied, remove the computer in the console; it is refused from then on.
- Remove local material by deleting the cert directory (`rm -rf ~/.asyx/certs/<clientId>`). The next setup reinstates access.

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
