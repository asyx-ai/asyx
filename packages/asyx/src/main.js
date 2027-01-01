#!/usr/bin/env node
import { exitForClock } from './lib/clock-words.js';
import { createRequire } from 'node:module';
import cmdSetup from "./commands/setup.js";
import cmdSts from "./commands/sts.js";
import { startDailyCheck, statusLines } from "./lib/upgrade.js";
import { recordHelper } from "./lib/keys.js";
import { endWith } from "./lib/end.js";
const require = createRequire(import.meta.url);
const pkg = require("../package.json");
export const CLI_VERSION = pkg.version;
if (!process.env.ASYX_CLIENT_VERSION)
    process.env.ASYX_CLIENT_VERSION = `asyx-cli@${CLI_VERSION}`;
export const CLI_DESCRIPTION = pkg.description;
process.on('unhandledRejection', (err) => {
    console.error('Unexpected error:', err?.message ?? err);
    process.exit(1);
});
const handleFailure = (label) => (err) => {
    exitForClock(err);
    console.error(`${label} failed:`, err?.message ?? err);
    endWith(1);
};
async function run() {
    const cmd = process.argv[2];
    startDailyCheck(process.argv.slice(2));
    try {
        recordHelper();
    }
    catch { }
    if (!cmd || cmd === "help" || cmd === "--help" || cmd === "-h") {
        console.log(`asyx ${CLI_VERSION}

Usage: asyx <command>

  Commands:
    setup                Enroll this machine (prints an approval link; opens your browser)
                         --no-open: opens no browser (with --json, for a program that shows the link itself)
    name check <name>    Is <name>.tunnel.asyx.ai available? (works before setup)
    name add <name>      Add <name>.tunnel.asyx.ai to your account as a new address
    port release --tcp|--udp <port>
                         Give a port back to your account's block (not while a tunnel runs on it)
    tunnel               Open an HTTP, TCP or UDP tunnel to a local port
    app create <name>    Create an app identity (its own key, certificate and address) from this device
    app export <name>    Hand an app's credentials over (--out <path>, a pipe, or --print)
    app create --ref <id> --accepts-agents
                         Create an app that accepts agents, such as Onty (--name <name>; the same --ref gives the same app)
                         --key file|chip: where its key is kept, in a file (what you get without it) or in ${process.platform === "win32" ? "this computer's" : "the Mac's"}
                         chip. asyx cannot check your program: with asyx's Go module it needs v0.5.0 or later for chip
                         --own: an app of your own, made without Onty; it needs --name
    app list             The apps kept on this machine
    app renew <id>       Give an app that accepts agents a new key and certificate (--key file|chip moves its key)
    app rekey <id>       The same when that app's key is missing on this computer (--key file|chip)
    app remove --app <id>
                         Give an app that accepts agents back to Asyx, with its agents (your own app has none)
    agent create         Create an agent identity from this computer (--slug <slug>, --request-id <id>)
                         --app <id>: for that app, such as Onty; without it the agent belongs to no app: an independent agent
    agent list           The agents on this computer, with their certificates' dates
    agent rename <id>    Give an agent another slug, your own short name for it (--clear takes it away)
    agent renew <id>     Give an agent a new key and certificate
    agent rekey <id>     The same for an agent whose key file is missing on this computer
    get onty             Download Onty, check it and start its installer (--version <v>; --out <folder>)
                         --json --wait: for a program: waits for the approval, opens no browser and says each step in a line of JSON
    status               Is this computer approved, and are agents on for it? (--json for scripts)
    upgrade              Upgrade asyx now (<version>, stable or latest; --back, --auto on|off, --dry-run)
    uninstall            Remove asyx from this computer; asks first (--yes, --remove-keys, --json)
    help                 Show this help

  Examples:
    asyx setup
    asyx setup --hostname orders-api      (or --random; add --json for agents)
    asyx setup --address fast             (use one of your addresses as this device's default)
    asyx name check orders-api
    asyx name add orders-api
    asyx tunnel --http --port 3000 --to orders-api.tunnel.asyx.ai
    asyx tunnel --tcp --port 5432 --to orders-api.tunnel.asyx.ai
    asyx tunnel --udp --port 27015 --to orders-api.tunnel.asyx.ai
    asyx app create orders-api            (--hostname <label>, --random or --address <existing>)
    asyx tunnel --http --port 3000 --app orders-api
    asyx app list                         (each app's state: active, revoked or deleted)
    asyx app forget orders-api            (remove this computer's copy of its credentials)
    asyx agent create --slug release-notes  (needs Agents on for this computer in the Asyx console)
    asyx app create --ref my-onty --accepts-agents   (the same --ref gives the same app again)

  Options for each tunnel type: asyx tunnel --help
  Documentation: https://www.asyx.ai/docs
`);
        process.exit(0);
    }
    if (cmd === "--version" || cmd === "-v") {
        console.log(`asyx ${CLI_VERSION}`);
        process.exit(0);
    }
    try {
        const { protectLineFor } = await import("./lib/computer-key.js");
        const line = await protectLineFor(process.argv.slice(2));
        if (line)
            console.error(line);
    }
    catch { }
    if (cmd === "setup") {
        cmdSetup(process.argv.slice(2)).catch(handleFailure('Setup'));
    }
    else if (cmd === "name") {
        const { default: cmdName } = await import("./commands/name.js");
        cmdName(process.argv.slice(3)).then(endWith, handleFailure('Name'));
    }
    else if (cmd === "port") {
        const { cmdPort } = await import("./commands/account.js");
        cmdPort(process.argv.slice(3)).then(endWith, handleFailure('Port release'));
    }
    else if (cmd === "sts") {
        cmdSts(process.argv.slice(2)).catch(handleFailure('STS'));
    }
    else if (cmd === "mqtt") {
        const { default: mqttCommand } = await import("./commands/mqtt.js");
        mqttCommand().catch(handleFailure('MQTT'));
    }
    else if (cmd === "app") {
        const { default: cmdApp } = await import("./commands/app.js");
        cmdApp(process.argv.slice(3)).then(endWith, handleFailure('App'));
    }
    else if (cmd === "agent") {
        const { default: cmdAgent } = await import("./commands/agent.js");
        cmdAgent(process.argv.slice(3)).then(endWith, handleFailure('Agent'));
    }
    else if (cmd === "service") {
        const { default: cmdService } = await import("./commands/service.js");
        cmdService(process.argv.slice(3)).then(endWith, handleFailure('Command'));
    }
    else if (cmd === "get") {
        const { default: cmdGet } = await import("./commands/get.js");
        cmdGet(process.argv.slice(3)).then(endWith, handleFailure('Get'));
    }
    else if (cmd === "upgrade") {
        const { default: cmdUpgrade } = await import("./commands/upgrade.js");
        cmdUpgrade(process.argv.slice(3)).then(endWith, handleFailure('Upgrade'));
    }
    else if (cmd === "uninstall") {
        const { default: cmdUninstall } = await import("./commands/uninstall.js");
        cmdUninstall(process.argv.slice(3)).then(endWith, handleFailure('Uninstall'));
    }
    else if (cmd === "status") {
        const { cmdStatus } = await import("./commands/agent.js");
        if (process.argv.length === 3)
            console.log(statusLines().join("\n"));
        cmdStatus(process.argv.slice(3)).then(endWith, handleFailure('Status'));
    }
    else if (cmd === "tunnel") {
        let args = process.argv.slice(3);
        const at = args.indexOf("--app");
        if (at !== -1) {
            const { appIdForTunnel, appRefusalForTunnel, reconcileApps } = await import("./commands/app.js");
            const name = args[at + 1];
            const rec = appIdForTunnel(name) ? null : await reconcileApps({ out: console.error });
            const appId = appIdForTunnel(name);
            if (!appId) {
                const gone = rec?.removed?.includes(String(name || '').trim().toLowerCase());
                if (!gone)
                    console.error(appRefusalForTunnel(name));
                process.exit(gone || /revoked/.test(appRefusalForTunnel(name) || '') ? 1 : 2);
            }
            process.env.ASYX_CLIENT_ID = appId;
            process.env.ASYX_APP_ID = appId;
            args = [...args.slice(0, at), ...args.slice(at + 2)];
        }
        const { default: tunnelCommand } = await import("./commands/tunnel.js");
        tunnelCommand(args).catch(handleFailure('Tunnel'));
    }
    else {
        console.log(`Unknown command: ${cmd}\nRun "asyx help" for the list of commands.`);
        process.exit(1);
    }
}
run();
