# Asyx

**Give an AI agent its own Asyx identity, and share what it builds through a tunnel.**

This repository mirrors the Asyx packages published on npm, so anyone can read the code and compare
releases. Each folder holds a package exactly as npm serves it. Development happens privately, and
every npm release updates this repository from the same build.

Pull requests are not accepted: the next release would overwrite them. To report a security issue,
see [SECURITY.md](SECURITY.md).

| Folder | npm package | What it is |
| --- | --- | --- |
| [packages/asyx](packages/asyx) | [`asyx`](https://www.npmjs.com/package/asyx) | The command-line client: give an AI agent its own Asyx identity (`asyx agent create`), and share what it builds through HTTP, TCP and UDP tunnels (`asyx tunnel`) |
| [packages/agent](packages/agent) | [`@asyx/agent`](https://www.npmjs.com/package/@asyx/agent) | The library for agent identities: give an AI agent its own Asyx identity from your Node.js code |
| [packages/tunnel](packages/tunnel) | [`@asyx/tunnel`](https://www.npmjs.com/package/@asyx/tunnel) | Node.js SDK: open a tunnel from your own app |
| [packages/mqtt-core](packages/mqtt-core) | [`@asyx/mqtt-core`](https://www.npmjs.com/package/@asyx/mqtt-core) | MQTT building blocks used by the client |
| [packages/mqtt-client](packages/mqtt-client) | [`@asyx/mqtt-client`](https://www.npmjs.com/package/@asyx/mqtt-client) | MQTT client used by the client |
| [packages/mqtt-broker-aws](packages/mqtt-broker-aws) | [`@asyx/mqtt-broker-aws`](https://www.npmjs.com/package/@asyx/mqtt-broker-aws) | AWS IoT connection settings used by the client |
| [examples/hello-world](examples/hello-world) | | A web server that opens its own tunnel when it starts |

The code is the published build, with comments removed at packing time. It does not by itself prove
that a package was built from readable source; publishing the commented source with builds linked
to it is the next step.

Documentation: https://www.asyx.ai/docs

The client is open source under Apache-2.0. The Asyx service and its backend are not.
All previously published versions of the five client packages (asyx, @asyx/tunnel, @asyx/mqtt-core, @asyx/mqtt-client and @asyx/mqtt-broker-aws) are also licensed under Apache-2.0.

Asyx is a registered trademark of Wishyeah, Inc. The Apache-2.0 licence does not grant permission to use the Asyx name or logo.
