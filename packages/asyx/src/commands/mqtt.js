import { constants as fsConstants } from 'node:fs';
import { access } from 'node:fs/promises';
import { join } from 'node:path';
import { AsyxMqttClient, controlWildcard, controlOpen, controlClose, controlStatus } from "@asyx/mqtt-client";
import { loadOrCreateClientId, getDeviceJsonPath } from "../lib/device.js";
import { inHome } from "../lib/printed-lines.js";
import { getSharedTransport } from "../lib/shared-transport.js";
export default async function mqtt() {
    const isDev = process.env.NODE_ENV === 'dev';
    if (!isDev) {
        console.error('This command is reserved for internal dev use. Set NODE_ENV=dev to proceed.');
        process.exit(2);
    }
    const deviceJsonPath = getDeviceJsonPath();
    await access(deviceJsonPath, fsConstants.F_OK).catch(() => {
        console.error(`This command is for dev use only. Missing ${inHome('.asyx/device.json')}`);
        process.exit(2);
    });
    const subcommand = process.argv[3];
    if (!subcommand || subcommand === "help") {
        console.log("MQTT Commands:\n  asyx mqtt listen   Listen for control messages\n  asyx mqtt inject   Inject test messages (dev only)\n  asyx mqtt broker   AWS IoT Core broker commands");
        process.exit(0);
    }
    if (subcommand === "listen") {
        await listen();
    }
    else if (subcommand === "inject") {
        await inject();
    }
    else if (subcommand === "broker") {
        const { default: brokerCommand } = await import("./mqtt-broker.js");
        await brokerCommand();
    }
    else if (subcommand === "connect") {
        await connect();
    }
    else {
        console.log(`Unknown mqtt subcommand: ${subcommand}`);
        process.exit(1);
    }
}
async function listen() {
    const clientId = loadOrCreateClientId();
    const topic = controlWildcard(clientId);
    console.log(`listening on control ${clientId}`);
    console.log(`topic: ${topic}`);
    const transport = getSharedTransport();
    const client = new AsyxMqttClient(transport, { clientId });
    await client.core.connect({ clientId });
    await client.subscribeControl();
    const unsubscribe = client.onMessage((message) => {
        const payload = JSON.parse(new TextDecoder().decode(message.payload));
        console.log(JSON.stringify(payload));
    });
    process.on('SIGINT', () => {
        console.log('\nShutting down...');
        unsubscribe();
        process.exit(0);
    });
    await new Promise(() => { });
}
async function inject() {
    let kind, port;
    for (let i = 4; i < process.argv.length; i++) {
        if (process.argv[i] === '--kind' && i + 1 < process.argv.length) {
            kind = process.argv[i + 1];
        }
        else if (process.argv[i] === '--port' && i + 1 < process.argv.length) {
            port = process.argv[i + 1];
        }
    }
    if (!kind || !port) {
        console.log("Usage: NODE_ENV=dev asyx mqtt inject --kind open|close|status --port <port>");
        process.exit(1);
    }
    if (kind !== 'open' && kind !== 'close' && kind !== 'status') {
        console.error('kind must be "open", "close", or "status"');
        process.exit(1);
    }
    const clientId = loadOrCreateClientId();
    const transport = getSharedTransport();
    const client = new AsyxMqttClient(transport, { clientId });
    await client.core.connect({ clientId });
    const command = {
        type: `cmd/${kind}`,
        port: parseInt(port, 10)
    };
    let controlTopic;
    if (kind === 'open') {
        controlTopic = controlOpen(clientId);
    }
    else if (kind === 'close') {
        controlTopic = controlClose(clientId);
    }
    else if (kind === 'status') {
        controlTopic = controlStatus(clientId);
    }
    await transport.publish({ topic: controlTopic, payload: JSON.stringify(command), qos: 0, retain: false });
    console.log(`Injected: ${JSON.stringify(command)}`);
    process.exit(0);
}
async function connect() {
    const { AwsIotTransport } = await import("@asyx/mqtt-broker-aws");
    const { AsyxMqttClient, topics } = await import("@asyx/mqtt-client");
    const { brokerTls } = await import("../lib/keys.js");
    const t = new AwsIotTransport(undefined, brokerTls);
    await t.connect();
    const { readFile } = await import('node:fs/promises');
    const { join: pathJoin } = await import('node:path');
    const deviceJsonPath = getDeviceJsonPath();
    const devJson = await readFile(deviceJsonPath, "utf8");
    const dev = JSON.parse(devJson);
    const clientId = dev.clientId;
    const cli = new AsyxMqttClient(t, { clientId });
    const wildcard = topics.controlWildcard(clientId);
    await cli.subscribeControlWildcard();
    console.log("✅ connected. subscribed:", wildcard);
    const reqTopic = topics.controlCmdRequest(clientId);
    await cli.publishRaw(reqTopic, JSON.stringify({ type: "cmd/request", port: 8000, when: Date.now() }));
    console.log("📤 published request:", reqTopic);
    const timer = setTimeout(() => { console.log("⌛ no response in 10s, exiting"); process.exit(0); }, 10000);
    cli.onMessage((m) => {
        console.log("📨 inbound:", m.topic, m.payload);
        clearTimeout(timer);
        process.exit(0);
    });
    return;
}
