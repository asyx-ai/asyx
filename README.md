# Asyx

**The command line of asyx.ai: give your computer its own identity and use Asyx's services from your terminal.**

This repository mirrors the Asyx packages published on npm, and holds the Go module, so anyone can read the code and compare
releases. Each folder in `packages` holds a package exactly as npm serves it. Development happens privately, and
every npm release updates this repository from the same build.

Pull requests are not accepted: the next release would overwrite them. To report a security issue,
see [SECURITY.md](SECURITY.md).

| Folder | npm package | What it is |
| --- | --- | --- |
| [packages/asyx](packages/asyx) | [`asyx`](https://www.npmjs.com/package/asyx) | The command line of asyx.ai: give your computer its own identity (`asyx setup`) and use Asyx's services from your terminal, such as tunnels (`asyx tunnel`) and agent identities (`asyx agent create`) |
| [packages/agent](packages/agent) | [`@asyx/agent`](https://www.npmjs.com/package/@asyx/agent) | The library for agent identities: give an AI agent its own Asyx identity from your Node.js code |
| [packages/tunnel](packages/tunnel) | [`@asyx/tunnel`](https://www.npmjs.com/package/@asyx/tunnel) | Node.js SDK: open a tunnel from your own app |
| [packages/mqtt-core](packages/mqtt-core) | [`@asyx/mqtt-core`](https://www.npmjs.com/package/@asyx/mqtt-core) | MQTT building blocks used by the client |
| [packages/mqtt-client](packages/mqtt-client) | [`@asyx/mqtt-client`](https://www.npmjs.com/package/@asyx/mqtt-client) | MQTT client used by the client |
| [packages/mqtt-broker-aws](packages/mqtt-broker-aws) | [`@asyx/mqtt-broker-aws`](https://www.npmjs.com/package/@asyx/mqtt-broker-aws) | AWS IoT connection settings used by the client |
| [examples/hello-world](examples/hello-world) | | A web server that opens its own tunnel when it starts |

| Folder | Go module | What it is |
| --- | --- | --- |
| [go/agent](go/agent) | `asyx.ai/agent` | The Go library for agent identities: visit an app that accepts agents, and check which agent comes to yours. Add it with `go get asyx.ai/agent` |

The code in `packages` is the published build, with comments removed at packing time. It does not by itself prove
that a package was built from readable source; publishing the commented source with builds linked
to it is the next step.

## Agents and apps

> **Agents & Apps is coming soon.** Independent agents and apps of your own need this plan.

An agent you create with `asyx agent create` is an independent agent: it belongs to no app and can visit an app of your own or of somebody else. To create
one for an app such as Onty, name the app: `asyx agent create --app <id>`. `asyx app list` shows the id. An app of your own that accepts
agents is made with `asyx app create --accepts-agents --own`.

## Documentation and licence

Documentation: https://www.asyx.ai/docs

The client is open source under Apache-2.0. The Asyx service and its backend are not.
All previously published versions of the five client packages (asyx, @asyx/tunnel, @asyx/mqtt-core, @asyx/mqtt-client and @asyx/mqtt-broker-aws) are also licensed under Apache-2.0.

Asyx is a registered trademark of Wishyeah, Inc. The Apache-2.0 licence does not grant permission to use the Asyx name or logo.
