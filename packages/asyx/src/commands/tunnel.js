import { constants as fsConstants } from 'node:fs';
import { access } from 'node:fs/promises';
import { join } from 'node:path';
import crypto from "node:crypto";
import logger from "#tunnel-core/lib/logger.js";
import { dispatch as dispatchEvt } from "#tunnel-core/mqtt/events/index.js";
import { MessageIngress } from "#tunnel-core/mqtt/ingress.js";
import { getDeviceJsonPath } from "../lib/device.js";
import './reject-messages.js';
async function explainAppStop(error) {
    const appId = process.env.ASYX_APP_ID;
    const why = error?.code === 'control_plane_connect_failed' || /identity_inactive/.test(`${error?.code} ${error?.details?.reason} ${error?.message}`) || error?.name === 'RefusedError';
    if (!appId || !why)
        return;
    try {
        const { explainAppFailure } = await import('./app.js');
        if (await explainAppFailure(appId))
            process.exit(1);
    }
    catch { }
}
import { exitInUse, printWaiting, tunnelOutput } from './in-use-messages.js';
import { createControlPlaneSession } from '#tunnel-core/control-plane/session.js';
import { publishRefreshRequestWithErrorHandling, jwtExpOf } from '#tunnel-core/lib/refresh-helpers.js';
export { publishRefreshRequestWithErrorHandling };
export default async function tunnel(args = []) {
    const deviceJsonPath = getDeviceJsonPath();
    const wantsHelp = args.includes('--help') || args.includes('-h');
    if (!wantsHelp)
        await access(deviceJsonPath, fsConstants.F_OK).catch(() => {
            console.error('This machine is not set up yet. Run "asyx setup" first (it opens your browser once), then run this command again.');
            process.exit(2);
        });
    const parsed = parseArgs(args);
    if (parsed.help || args.length === 0) {
        logger.info("cli.help", {});
        process.stdout.write(`Usage:
  asyx tunnel --http --port <n> --to <hostname> [--secgroup <slug>]
      HTTP tunnel: a public HTTPS URL for a web app on localhost:<n>.
      --secgroup <slug>   QuickPass security group; only its members can open the URL

  asyx tunnel --tcp --port <n> --to <hostname> [--name <alias>] [--external-port <p>]
      TCP tunnel: a public TCP port for a service on localhost:<n> (databases, SSH, games).

  asyx tunnel --udp --port <n> --to <hostname> [--external-port <p>]
      UDP tunnel: a public UDP port for a service on localhost:<n> (games, realtime apps).

  asyx tunnel --minecraft --to <hostname> [--port <n>] [--name <alias>]
      Minecraft server (default port 25565); players connect with the hostname only.

  --to <hostname>       the address this tunnel serves, e.g. --to orders-api.tunnel.asyx.ai: any
                        address of your account; without it, this device's default address
  --external-port <p>   a specific public port of your account's 10-port block, opened under the
                        address you name (a port labelled for another address moves here when
                        nothing runs on it); without it, the address keeps its own port
  --replace             take over this address's running tunnel of the same kind (it is told and stops)
  --wait                if the address already runs this kind, keep trying every 30 s instead of exiting
  --json                print refusals and the HTTP live address as JSON

For TCP and UDP the port is the address: any of your hostnames with that port reaches the same tunnel,
and the hostname you open it under is a label you change by naming the port.

One address runs one HTTP, one TCP and one UDP tunnel at a time. A second tunnel of
the same kind is refused with the reason and exit code 75 (also when a tunnel is
taken over by --replace), so a service manager can be told not to restart on it.

Tunnels forward to 127.0.0.1 only and reconnect on their own after a network or
server interruption. Press Ctrl+C to stop. Docs: https://www.asyx.ai/docs
`);
        return;
    }
    if (parsed.to)
        process.env.ASYX_TUNNEL_TO = parsed.to;
    if (parsed.replace)
        process.env.ASYX_TUNNEL_REPLACE = '1';
    tunnelOutput.json = parsed.json === true;
    tunnelOutput.wait = parsed.wait === true;
    tunnelOutput.rerun = parsed.replace ? null : `asyx ${['tunnel', ...args.filter((a) => a !== '--wait' && a !== '--json')].join(' ')}`;
    if (args[0] === "connect")
        return connect();
    if (parsed.minecraft) {
        parsed.tcp = true;
        if (!parsed.port) {
            parsed.port = 25565;
        }
        parsed.kind = 'minecraft';
    }
    if (parsed.tcp && parsed.http) {
        logger.error("cli.args.invalid", { reason: "--tcp and --http are mutually exclusive" });
        process.stderr.write("Error: --tcp and --http are mutually exclusive\n");
        process.exit(2);
    }
    if (parsed.tcp && parsed.udp) {
        logger.error("cli.args.invalid", { reason: "--tcp and --udp are mutually exclusive" });
        process.stderr.write("Error: --tcp and --udp are mutually exclusive\n");
        process.exit(2);
    }
    if (parsed.udp && parsed.http) {
        logger.error("cli.args.invalid", { reason: "--udp and --http are mutually exclusive" });
        process.stderr.write("Error: --udp and --http are mutually exclusive\n");
        process.exit(2);
    }
    if (parsed.http && !parsed.port) {
        logger.error("cli.args.invalid", { reason: "--http requires --port" });
        process.exit(2);
    }
    if (parsed.tcp && !parsed.port) {
        logger.error("cli.args.invalid", { reason: "--tcp requires --port" });
        process.stderr.write("Error: --tcp requires --port\n");
        process.exit(2);
    }
    if (parsed.udp && !parsed.port) {
        logger.error("cli.args.invalid", { reason: "--udp requires --port" });
        process.stderr.write("Error: --udp requires --port\n");
        process.exit(2);
    }
    if (parsed.port && !parsed.http && !parsed.tcp && !parsed.udp) {
        logger.error("cli.args.invalid", { reason: "--port requires --http, --tcp, or --udp" });
        process.stderr.write("Error: --port requires --http, --tcp, or --udp\n");
        process.exit(2);
    }
    if (parsed.http && parsed.port) {
        if (parsed.secGroupSlug) {
            logger.info("qp.requested", { group: parsed.secGroupSlug });
        }
        return httpTunnel(parsed.port, parsed.secGroupSlug);
    }
    if (parsed.tcp && parsed.port) {
        const target = buildTcpTarget(parsed.port);
        if (!isLocalhostTarget(target)) {
            logger.error("cli.args.invalid", {
                reason: `TCP tunnels in v4.1 can only target localhost (127.0.0.1 / ::1 / localhost). Got: ${target}`
            });
            process.stderr.write(`Error: TCP tunnels in v4.1 can only target localhost (127.0.0.1 / ::1 / localhost).\n`);
            process.exit(2);
        }
        return tcpTunnel(parsed.port, parsed.serviceName, parsed.kind, parsed.externalPort);
    }
    if (parsed.udp && parsed.port) {
        const targetHost = parsed.targetHost || '127.0.0.1';
        const targetPort = parsed.port;
        if (targetPort < 1 || targetPort > 65535) {
            logger.error("cli.args.invalid", {
                reason: `Invalid targetPort: ${targetPort} (must be 1-65535)`
            });
            process.stderr.write(`Error: --port must be between 1 and 65535. Got: ${targetPort}\n`);
            process.exit(2);
        }
        const { validateTargetHost } = await import('./validate-target-host.js');
        let validationResult;
        try {
            validationResult = await validateTargetHost(targetHost);
        }
        catch (error) {
            logger.error("cli.args.invalid", {
                reason: `Failed to resolve --target-host: ${error.message}`
            });
            process.stderr.write(`Error: Failed to resolve --target-host "${targetHost}": ${error.message}\n`);
            process.exit(2);
        }
        if (!validationResult.isLoopback) {
            logger.error("cli.args.invalid", {
                reason: `UDP tunnels in v4.1 can only target localhost. Got: ${targetHost} (resolved to: ${validationResult.resolvedIPs.join(', ')})`
            });
            process.stderr.write(`Error: --target-host must resolve to loopback addresses only (127.0.0.1 / ::1).\n`);
            process.stderr.write(`  Target: ${targetHost}\n`);
            process.stderr.write(`  Resolved IPs: ${validationResult.resolvedIPs.join(', ')}\n`);
            process.exit(2);
        }
        return udpTunnel(targetPort, parsed.externalPort, targetHost);
    }
    logger.error("cli.args.unknown", { args: args.join(' ') });
    process.stderr.write(`Unknown subcommand or invalid flags: ${args.join(' ')}\n`);
    process.exit(2);
}
function findClosestFlag(unknownFlag, knownFlags) {
    const normalize = (str) => str.replace(/_/g, '-').toLowerCase();
    const normalizedUnknown = normalize(unknownFlag);
    for (const known of knownFlags) {
        if (normalize(known) === normalizedUnknown) {
            return known;
        }
    }
    let closest = null;
    for (const known of knownFlags) {
        const normalizedKnown = normalize(known);
        if (normalizedKnown.includes(normalizedUnknown) || normalizedUnknown.includes(normalizedKnown)) {
            if (!closest || Math.abs(normalizedKnown.length - normalizedUnknown.length) < Math.abs(normalize(closest).length - normalizedUnknown.length)) {
                closest = known;
            }
        }
    }
    return closest;
}
const KNOWN_TUNNEL_FLAGS = [
    '--http',
    '--tcp',
    '--udp',
    '--minecraft',
    '--port',
    '--name',
    '--secgroup',
    '--to',
    '--replace',
    '--wait',
    '--json',
    '--target-host',
    '--external-port',
    '--ext-port',
    '--help',
    '-h'
];
function parseArgs(args) {
    const parsed = {};
    const consumed = new Set();
    for (let i = 0; i < args.length; i++) {
        if (consumed.has(i))
            continue;
        const arg = args[i];
        if (arg === '--http') {
            parsed.http = true;
            consumed.add(i);
        }
        else if (arg === '--tcp') {
            parsed.tcp = true;
            consumed.add(i);
        }
        else if (arg === '--udp') {
            parsed.udp = true;
            consumed.add(i);
        }
        else if (arg === '--minecraft') {
            parsed.minecraft = true;
            consumed.add(i);
        }
        else if (arg === '--port') {
            if (i + 1 < args.length) {
                const port = parseInt(args[i + 1], 10);
                if (isNaN(port) || port < 1 || port > 65535) {
                    logger.error("cli.args.port_invalid", { value: args[i + 1] });
                    process.stderr.write(`Error: Invalid port number: ${args[i + 1]}\n`);
                    process.exit(2);
                }
                parsed.port = port;
                consumed.add(i);
                consumed.add(i + 1);
                i++;
            }
            else {
                logger.error("cli.args.port_missing", {});
                process.stderr.write("Error: --port requires a port number\n");
                process.exit(2);
            }
        }
        else if (arg === '--name') {
            if (i + 1 < args.length) {
                parsed.serviceName = args[i + 1];
                consumed.add(i);
                consumed.add(i + 1);
                i++;
            }
            else {
                logger.error("cli.args.name_missing", {});
                process.stderr.write("Error: --name requires a service name\n");
                process.exit(2);
            }
        }
        else if (arg === '--replace' || arg === '--wait' || arg === '--json') {
            parsed[arg.slice(2)] = true;
            consumed.add(i);
        }
        else if (arg === '--to') {
            const v = args[i + 1];
            const host = v ? String(v).trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/[/?#].*$/, '').replace(/\.$/, '') : '';
            if (!host || !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(host)) {
                logger.error("cli.args.to_invalid", {});
                process.stderr.write("Error: --to needs a hostname, for example --to orders-api.tunnel.asyx.ai\n");
                process.exit(2);
            }
            parsed.to = host;
            consumed.add(i);
            consumed.add(i + 1);
            i++;
        }
        else if (arg === '--secgroup') {
            if (i + 1 < args.length) {
                parsed.secGroupSlug = args[i + 1];
                consumed.add(i);
                consumed.add(i + 1);
                i++;
            }
            else {
                logger.error("cli.args.secgroup_missing", {});
                process.stderr.write("Error: --secgroup requires a slug\n");
                process.exit(2);
            }
        }
        else if (arg === '--target-host') {
            if (i + 1 < args.length) {
                parsed.targetHost = args[i + 1];
                consumed.add(i);
                consumed.add(i + 1);
                i++;
            }
            else {
                logger.error("cli.args.target_host_missing", {});
                process.stderr.write("Error: --target-host requires a host value\n");
                process.exit(2);
            }
        }
        else if (arg === '--external-port' || arg === '--ext-port') {
            if (i + 1 < args.length) {
                const externalPort = parseInt(args[i + 1], 10);
                if (isNaN(externalPort) || externalPort < 1 || externalPort > 65535) {
                    logger.error("cli.args.external_port_invalid", { value: args[i + 1] });
                    process.stderr.write(`Error: Invalid external port number: ${args[i + 1]}\n`);
                    process.exit(2);
                }
                parsed.externalPort = externalPort;
                consumed.add(i);
                consumed.add(i + 1);
                i++;
            }
            else {
                logger.error("cli.args.external_port_missing", {});
                process.stderr.write("Error: --external-port requires a port number\n");
                process.exit(2);
            }
        }
        else if (arg === '--help' || arg === '-h') {
            parsed.help = true;
            consumed.add(i);
        }
        else if (arg.startsWith('--')) {
            const closest = findClosestFlag(arg, KNOWN_TUNNEL_FLAGS);
            if (closest) {
                process.stderr.write(`Error: Unknown option: ${arg}. Did you mean: ${closest}?\n`);
            }
            else {
                process.stderr.write(`Error: Unknown option: ${arg}\n`);
            }
            process.exit(1);
        }
    }
    return parsed;
}
async function connect() {
    const { AwsIotTransport } = await import("@asyx/mqtt-broker-aws");
    const { loadAwsIotConfig } = await import("../lib/aws-iot-config.js");
    const { MqttCore } = await import("@asyx/mqtt-core");
    const { default: clientPolicyFactory } = (await import("@asyx/mqtt-client/dist/policy.js").catch(() => ({ default: null })));
    let cfg;
    try {
        cfg = loadAwsIotConfig();
    }
    catch (e) {
        logger.error("config.error", { error: e?.message || String(e) });
        process.exit(1);
    }
    logger.info("mqtt.connect.start", {});
    if (/^\d{12}-ats\.iot\./.test(cfg.endpoint)) {
        logger.error("mqtt.endpoint.invalid", { endpoint: cfg.endpoint });
        process.exit(1);
    }
    try {
        const { promises: dns } = await import("node:dns");
        await dns.lookup(cfg.endpoint);
    }
    catch {
        logger.error("mqtt.endpoint.unresolved", { endpoint: cfg.endpoint });
        process.exit(1);
    }
    const t = new AwsIotTransport(logger);
    const policy = clientPolicyFactory ? clientPolicyFactory(cfg.clientId) : { canPublish: () => true, canSubscribe: () => true };
    const core = new MqttCore(t, policy);
    const evtWildcard = `asyx/tunnel/clients/${cfg.clientId}/evt/#`;
    const cmdOpenTopic = `asyx/tunnel/clients/${cfg.clientId}/cmd/open`;
    const registrationTopic = `asyx/tunnel/clients/${cfg.clientId}/cmd/open`;
    const acknowledgmentTopic = `asyx/tunnel/clients/${cfg.clientId}/evt/ack`;
    async function performSessionRegistration(ingress) {
        const sessionId = crypto.randomUUID();
        const manifestVersion = Date.now().toString();
        const issuedAt = new Date().toISOString();
        const { getFpHash } = await import("#tunnel-core/lib/fingerprint.js");
        const fingerprint = await getFpHash(cfg.clientId);
        if (fingerprint.fph === 'unavailable') {
            logger.warn("fingerprint.unavailable", { clientId: cfg.clientId });
            process.stderr.write('⚠️ hardware fingerprint unavailable; coordinator may require setup.\n');
        }
        const registrationPayload = {
            clientId: cfg.clientId,
            sessionId,
            manifestVersion,
            issuedAt,
            ...fingerprint
        };
        const ackPromise = ingress.awaitSessionId(sessionId, acknowledgmentTopic, 5000);
        await core.publish({
            topic: registrationTopic,
            payload: JSON.stringify(registrationPayload),
            qos: 1,
            retain: false
        });
        try {
            await ackPromise;
        }
        catch (error) {
            logger.warn("cp.registration.timeout", { error: error.message });
        }
    }
    try {
        await core.connect({ protocol: "tls", keepalive: 30, clean: true });
    }
    catch (e) {
        logger.error("mqtt.connect.failed", { error: e?.message || String(e) });
        process.exit(1);
    }
    await core.subscribe(evtWildcard, 0);
    const ingress = new MessageIngress({
        maxAwaiters: 100,
        observability: process.env.ASYX_DEBUG === '1',
        logger
    });
    ingress.setDispatcher(dispatchEvt);
    core.onMessage(async (m) => {
        try {
            await ingress.handleMessage(m);
        }
        catch (e) {
            if (e && e.code === "SETUP_REQUIRED") {
                process.stderr.write(`❌ ${e.message}\n`);
                try {
                    await core.end();
                }
                catch { }
                process.exit(2);
            }
            if (e && typeof e.code === "string" && e.code.startsWith("ERROR_")) {
                process.stderr.write(`❌ ${e.message}\n`);
                try {
                    await core.end();
                }
                catch { }
                process.exit(1);
            }
            process.stderr.write(`❌ Unexpected: ${e?.message || String(e)}\n`);
            try {
                await core.end();
            }
            catch { }
            process.exit(1);
        }
    });
    await performSessionRegistration(ingress);
    let shuttingDown = false;
    const onSig = async (sig) => {
        if (shuttingDown)
            return;
        shuttingDown = true;
        logger.info("cli.shutdown", { sig });
        const killer = setTimeout(() => {
            logger.error("cli.shutdown.timeout", {});
            process.exit(0);
        }, 3000);
        try {
            await core.end();
        }
        catch (e) { }
        clearTimeout(killer);
        process.exit(0);
    };
    process.once("SIGINT", onSig);
    process.once("SIGTERM", onSig);
    await new Promise(() => { });
}
function printRefusedRenewal(n) {
    if (n?.code === 'relay_address_refused')
        process.stderr.write(`${n.message} This tunnel was not renewed. If it stops, start it again.\n`);
}
const REFUSED_ADDRESS_MESSAGE = 'The tunnel service sent an address that is not an Asyx relay, so nothing was connected to it.';
function printRefusedReopen(r) {
    if (r?.code === 'reopen_limit')
        process.stderr.write('The tunnel was closed 3 times in 10 minutes; not reopening again. Start it again when you are ready.\n');
    else if (r?.code === 'relay_address_refused')
        process.stderr.write(`${REFUSED_ADDRESS_MESSAGE} If it stops, start it again.\n`);
    else
        process.stderr.write(`The tunnel's lease was closed and reopening it was refused (${r?.code || 'refused'}).\n`);
}
async function httpTunnel(localPort, secGroupSlug) {
    logger.info("cli.http.start", { localPort, secGroupSlug });
    process.stdout.write(`⚙️ Initializing tunnel on port ${localPort}…\n`);
    const { loadAwsIotConfig } = await import("../lib/aws-iot-config.js");
    const { readFileSync } = await import("node:fs");
    let cfg;
    try {
        cfg = loadAwsIotConfig();
    }
    catch (e) {
        logger.error("config.error", { error: e?.message || String(e) });
        process.stderr.write(`Config error: ${e?.message || e}\n`);
        process.exit(1);
    }
    logger.info("cli.http.control_plane.establish", {});
    process.stdout.write(`🔐 Negotiating control-plane security…\n`);
    const { createHttpTunnel } = await import("#tunnel-core/flows/http.js");
    const handle = createHttpTunnel({
        waitIfInUse: tunnelOutput.wait === true,
        credentials: { endpoint: cfg.endpoint, clientId: cfg.clientId, ca: readFileSync(cfg.caPath), cert: readFileSync(cfg.certPath), key: readFileSync(cfg.keyPath) },
        localPort,
        secGroupSlug,
        logger,
        onObserve: (line) => console.log(line),
    });
    handle.on('notice', (n) => { if (n?.code === 'address_in_use_waiting')
        printWaiting(n); });
    handle.on('notice', printRefusedRenewal);
    const shareState = { told: false, group: null };
    handle.on('reopened', (r) => {
        process.stdout.write(`↻ The tunnel's lease was closed; reopened it${r?.publicPort ? ` on the same port ${r.publicPort}` : ''}.\n`);
        noteShareReopen(shareState, 'http', localPort, handle.assignment?.quickpassSlug, handle.assignment?.fqdn, handle.assignment?.publicPort);
    });
    handle.on('reopen_refused', printRefusedReopen);
    handle.on('control-connected', () => process.stdout.write("✅ Control-plane sealed\n"));
    handle.on('control-offline', ({ reason }) => process.stderr.write(`[mqtt] Control-plane connection lost: ${reason}\n`));
    handle.on('control-fatal', ({ reason }) => {
        process.stderr.write(`❌ Fatal control-plane error: ${reason}\n`);
        process.exit(1);
    });
    handle.on('notice', ({ code, reason, mqttReason, retry, port }) => {
        const mqttSuffix = (mqttReason && mqttReason !== 'unknown') ? `. MQTT reason: ${mqttReason}` : '';
        if (code === 'control_plane_offline')
            process.stdout.write(`⚠️  Control-plane offline (${reason})${mqttSuffix}. Waiting for reconnect…\n`);
        else if (code === 'control_plane_timeout')
            process.stdout.write(`⚠️  Control-plane offline (timeout)${mqttSuffix}. Waiting for reconnect…\n`);
        else if (code === 'jwt_expired_offline')
            process.stdout.write(`❌ JWT expired while control-plane was offline. Exiting.\n`);
        else if (code === 'quickpass_refresh_delayed')
            process.stdout.write(`⚠️  QuickPass token refresh delayed – reconnecting control plane… (retry ${retry})\n`);
        else if (code === 'local_service_unreachable')
            process.stdout.write(`⚠️  Nothing is answering on localhost:${port}. The tunnel stays up; visitors see a "not reachable" page until your app is back.\n`);
        else if (code === 'local_service_back')
            process.stdout.write(`✅ Your app on localhost:${port} is answering again.\n`);
    });
    handle.on('closed', ({ error }) => {
        if (!error)
            return;
        if (error.code === 'setup_required') {
            process.stderr.write(`❌ ${error.message}\n`);
            process.exit(2);
        }
        if (error.details?.exitCode !== undefined)
            process.exit(error.details.exitCode);
        if (error.name === 'RefusedError') {
            explainAppStop(error).then(() => { process.stderr.write(`❌ ${error.message}\n`); process.exit(1); });
            return;
        }
        process.stderr.write(`❌ Unexpected: ${error.message}\n`);
        process.exit(1);
    });
    try {
        await handle.open();
    }
    catch (error) {
        await explainAppStop(error);
        if (error.code === 'address_in_use')
            exitInUse(error.details);
        switch (error.code) {
            case 'control_plane_connect_failed':
                process.stderr.write(`Tunnel command failed: ${error.message}\n`);
                break;
            case 'assignment_failed': break;
            case 'tunnel_connect_failed':
                process.stderr.write(`❌ Tunnel connection failed: ${error.message}\n`);
                break;
            default: process.stderr.write(`❌ Unexpected: ${error?.message || String(error)}\n`);
        }
        process.exit(1);
    }
    const assignment = handle.assignment;
    const leaseMinutes = Math.floor(assignment.leaseMs / 60000);
    if (secGroupSlug && assignment.quickpassSlug) {
        process.stdout.write(`🛡️ QuickPass secured (group=${assignment.quickpassSlug})\n`);
    }
    process.stdout.write(tunnelOutput.json ? httpLiveJson(assignment, localPort) : httpLiveLines(assignment, localPort));
    tellShare(shareState, 'http', localPort, assignment?.quickpassSlug, assignment?.fqdn, assignment?.publicPort);
    const logLevel = (process.env.ASYX_LOG_LEVEL || process.env.LOG_LEVEL || 'warn').toLowerCase();
    if (logLevel === 'info' || logLevel === 'debug') {
        process.stdout.write(`   Relay: ${assignment.relayId}\n`);
        process.stdout.write(`   Lease window: ${leaseMinutes} minutes (auto-renews while active)\n`);
    }
    process.stdout.write(`   Press Ctrl+C to stop\n`);
    let shuttingDown = false;
    const onSig = async (sig) => {
        if (shuttingDown)
            return;
        shuttingDown = true;
        logger.info("cli.signal.shutdown", { sig });
        process.stdout.write(`signal ${sig} — shutting down…\n`);
        const killer = setTimeout(() => {
            logger.error("tunnel.close.timeout", {});
            process.stderr.write("tunnel.close() timed out; forcing exit\n");
            process.exit(0);
        }, 3000);
        try {
            const bye = await handle.goodbye?.(2000);
            logger.debug('tunnel.goodbye', { result: bye });
        }
        catch (e) {
            logger.debug('tunnel.goodbye.error', { error: e?.message });
        }
        try {
            handle.tunnel.close();
        }
        catch (e) {
            logger.error('tunnel.close.error', { error: e.message });
            process.stderr.write(`Error closing tunnel: ${e.message}\n`);
        }
        try {
            await handle.mqttClient.disconnect();
        }
        catch (e) {
            logger.debug('mqtt.control_plane.disconnect.error', { error: e.message });
        }
        clearTimeout(killer);
        process.exit(0);
    };
    process.once("SIGINT", onSig);
    process.once("SIGTERM", onSig);
    try {
        process.once('SIGUSR2', () => {
            logger.debug('jwt.refresh.trigger', { source: 'signal', sig: 'SIGUSR2' });
            try {
                handle.attemptJwtRefresh();
            }
            catch (e) {
                logger.error('jwt.refresh.trigger.error', { error: e?.message || String(e) });
            }
        });
    }
    catch { }
    await new Promise(() => { });
}
function buildTcpTarget(port) {
    return `127.0.0.1:${port}`;
}
function isLocalhostTarget(target) {
    const host = target.split(':')[0];
    const normalizedHost = host.toLowerCase();
    const allowedHosts = ['127.0.0.1', '::1', 'localhost'];
    return allowedHosts.includes(normalizedHost);
}
async function tcpTunnel(localPort, serviceName, kind = null, requestedExternalPort = null) {
    logger.info('cli.tcp.start', { localPort, serviceName });
    process.stdout.write(`⚙️ Initializing TCP tunnel on port ${localPort}…\n`);
    const target = buildTcpTarget(localPort);
    logger.info('cli.tcp.target', { target });
    const { loadAwsIotConfig } = await import("../lib/aws-iot-config.js");
    const { readFileSync } = await import("node:fs");
    let cfg;
    try {
        cfg = loadAwsIotConfig();
    }
    catch (e) {
        logger.error("config.error", { error: e?.message || String(e) });
        process.stderr.write(`Config error: ${e?.message || e}\n`);
        process.exit(1);
    }
    logger.info("cli.tcp.control_plane.establish", {});
    process.stdout.write(`🔐 Negotiating control-plane security…\n`);
    const { createTcpTunnel } = await import("#tunnel-core/flows/tcp.js");
    const handle = createTcpTunnel({
        waitIfInUse: tunnelOutput.wait === true,
        credentials: { endpoint: cfg.endpoint, clientId: cfg.clientId, ca: readFileSync(cfg.caPath), cert: readFileSync(cfg.certPath), key: readFileSync(cfg.keyPath) },
        localPort,
        target,
        serviceName,
        kind,
        requestedExternalPort,
        logger,
        onObserve: (line) => console.log(line),
    });
    handle.on('notice', (n) => { if (n?.code === 'address_in_use_waiting')
        printWaiting(n); });
    handle.on('notice', printRefusedRenewal);
    const shareState = { told: false, group: null };
    handle.on('reopened', (r) => {
        process.stdout.write(`↻ The tunnel's lease was closed; reopened it${r?.publicPort ? ` on the same port ${r.publicPort}` : ''}.\n`);
        noteShareReopen(shareState, 'tcp', localPort, handle.assignment?.quickpassSlug, handle.assignment?.fqdn, handle.assignment?.publicPort);
    });
    handle.on('reopen_refused', printRefusedReopen);
    handle.on('control-connected', () => process.stdout.write("✅ Control-plane sealed\n"));
    handle.on('control-fatal', ({ reason }) => {
        process.stderr.write(`❌ Fatal control-plane error: ${reason}\n`);
        process.exit(1);
    });
    handle.on('closed', ({ error }) => {
        if (!error)
            return;
        if (error.code === 'setup_required') {
            process.stderr.write(`❌ ${error.message}\n`);
            process.exit(2);
        }
        if (error.details?.exitCode !== undefined)
            process.exit(error.details.exitCode);
        if (error.name === 'RefusedError') {
            process.stderr.write(`❌ ${error.message}\n`);
            process.exit(1);
        }
        process.stderr.write(`❌ Unexpected: ${error.message}\n`);
        process.exit(1);
    });
    handle.on('assigned', ({ tcpAliasFqdn, srvProvisioned, srvFqdn, fqdn, publicPort, aliasRequestedButFailed, portMoved }) => {
        if (portMoved?.from)
            process.stdout.write(`Port ${portMoved.port} moved from ${portMoved.from} to ${portMoved.to}.\n`);
        const mc = minecraftMoveLine(portMoved);
        if (mc)
            process.stdout.write(mc);
        if (tcpAliasFqdn) {
            process.stdout.write(`Your TCP server is available at:\n\n`);
            process.stdout.write(`  ${tcpAliasFqdn}\n`);
            process.stdout.write(`  or\n`);
            process.stdout.write(`  ${fqdn}:${publicPort}\n`);
            if (srvProvisioned && srvFqdn) {
                process.stdout.write(`\n  Minecraft clients can connect to: ${srvFqdn.replace('_minecraft._tcp.', '')} (SRV record)\n`);
            }
        }
        else if (srvProvisioned && srvFqdn) {
            process.stdout.write(`Your TCP server is available at:\n\n`);
            process.stdout.write(`  ${fqdn}:${publicPort}\n`);
            process.stdout.write(`\n  Minecraft clients can connect to: ${srvFqdn.replace('_minecraft._tcp.', '')} (SRV record, no port needed)\n`);
        }
        else if (aliasRequestedButFailed) {
            process.stdout.write(`Your TCP server is available at:\n\n`);
            process.stdout.write(`  ${fqdn}:${publicPort}\n`);
            process.stdout.write(`  (alias unavailable; using host:port only)\n`);
        }
        else {
            process.stdout.write(`Your TCP server is available at:\n\n`);
            process.stdout.write(`  ${fqdn}:${publicPort}\n`);
        }
    });
    try {
        await handle.open();
    }
    catch (error) {
        await explainAppStop(error);
        if (error.code === 'address_in_use')
            exitInUse(error.details);
        const d = error.details || {};
        switch (error.code) {
            case 'control_plane_connect_failed':
                process.stderr.write(`Tunnel command failed: ${error.message}\n`);
                break;
            case 'tcp_port_out_of_block':
                process.stderr.write(`Requested external port ${d.requestedPort} is outside your assigned block ${d.blockStart}–${d.blockEnd}.\n`);
                break;
            case 'tcp_port_already_in_use':
                process.stderr.write(`External port ${d.requestedPort} is already in use by another active tunnel.\n`);
                break;
            case 'tcp_port_block_exhausted_for_tenant':
            case 'tcp_port_block_exhausted':
                process.stderr.write(`All 10 ports in your block ${d.blockStart}–${d.blockEnd} are currently in use.\n`);
                break;
            case 'tcp_port_capacity_exhausted':
                process.stderr.write(`Relay TCP port capacity exhausted. Please retry later.\n`);
                break;
            case 'tenant_tcp_lease_limit_reached':
                process.stderr.write(`Tenant TCP lease limit reached on relay ${d.relayId}\n`);
                break;
            case 'assignment_failed':
                process.stderr.write(`❌ Tunnel assignment failed: ${error.message}\n`);
                break;
            case 'tunnel_connect_failed': break;
            default: process.stderr.write(`❌ Unexpected: ${error?.message || String(error)}\n`);
        }
        process.exit(1);
    }
    const assignment = handle.assignment;
    process.stdout.write(`🔌 TCP tunnel active (ready for connections)\n`);
    process.stdout.write(`   Target: 127.0.0.1:${localPort}\n`);
    tellShare(shareState, 'tcp', localPort, assignment?.quickpassSlug, assignment?.fqdn, assignment?.publicPort);
    const logLevel = (process.env.ASYX_LOG_LEVEL || process.env.LOG_LEVEL || 'warn').toLowerCase();
    if (logLevel === 'info' || logLevel === 'debug') {
        process.stdout.write(`   Relay: ${assignment.relayId}\n`);
        const leaseMinutes = Math.floor(assignment.leaseMs / 60000);
        process.stdout.write(`   Lease window: ${leaseMinutes} minutes\n`);
    }
    process.stdout.write(`   Press Ctrl+C to stop\n`);
    let shuttingDown = false;
    const onSig = async (sig) => {
        if (shuttingDown)
            return;
        shuttingDown = true;
        logger.info("cli.signal.shutdown", { sig });
        process.stdout.write(`\nsignal ${sig} — shutting down…\n`);
        const killer = setTimeout(() => {
            logger.error("tunnel.close.timeout", {});
            process.stderr.write("tunnel.close() timed out; forcing exit\n");
            process.exit(0);
        }, 3000);
        try {
            await handle.close();
        }
        catch (e) {
            logger.debug('tunnel.shutdown.error', { error: e.message });
        }
        clearTimeout(killer);
        process.exit(0);
    };
    process.once("SIGINT", onSig);
    process.once("SIGTERM", onSig);
    await new Promise(() => { });
}
async function udpTunnel(targetPort, requestedExternalPort = null, targetHost = '127.0.0.1') {
    logger.info('cli.udp.start', { targetPort, requestedExternalPort, targetHost });
    process.stdout.write(`⚙️ Initializing UDP tunnel to ${targetHost}:${targetPort}…\n`);
    logger.info('cli.udp.target', { target: `${targetHost}:${targetPort}` });
    const { loadAwsIotConfig } = await import("../lib/aws-iot-config.js");
    const { readFileSync } = await import("node:fs");
    let cfg;
    try {
        cfg = loadAwsIotConfig();
    }
    catch (e) {
        logger.error("config.error", { error: e?.message || String(e) });
        process.stderr.write(`Config error: ${e?.message || e}\n`);
        process.exit(1);
    }
    logger.info("cli.udp.control_plane.establish", {});
    process.stdout.write(`🔐 Negotiating control-plane security…\n`);
    const { createUdpTunnel } = await import("#tunnel-core/flows/udp.js");
    const handle = createUdpTunnel({
        waitIfInUse: tunnelOutput.wait === true,
        credentials: { endpoint: cfg.endpoint, clientId: cfg.clientId, ca: readFileSync(cfg.caPath), cert: readFileSync(cfg.certPath), key: readFileSync(cfg.keyPath) },
        targetPort,
        targetHost,
        requestedExternalPort,
        logger,
        onObserve: (line) => console.log(line),
    });
    handle.on('notice', (n) => { if (n?.code === 'address_in_use_waiting')
        printWaiting(n); });
    handle.on('notice', printRefusedRenewal);
    const shareState = { told: false, group: null };
    handle.on('reopened', (r) => {
        process.stdout.write(`↻ The tunnel's lease was closed; reopened it${r?.publicPort ? ` on the same port ${r.publicPort}` : ''}.\n`);
        noteShareReopen(shareState, 'udp', targetPort, handle.assignment?.quickpassSlug, handle.assignment?.fqdn, handle.assignment?.publicPort);
    });
    handle.on('reopen_refused', printRefusedReopen);
    handle.on('control-connected', () => process.stdout.write("✅ Control-plane sealed\n"));
    handle.on('control-offline', ({ reason }) => process.stderr.write(`[mqtt] Control-plane connection lost: ${reason}\n`));
    handle.on('control-fatal', ({ reason }) => {
        process.stderr.write(`❌ Fatal control-plane error: ${reason}\n`);
        process.exit(1);
    });
    handle.on('closed', ({ error }) => {
        if (!error)
            return;
        if (error.code === 'setup_required') {
            process.stderr.write(`❌ ${error.message}\n`);
            process.exit(2);
        }
        if (error.details?.exitCode !== undefined)
            process.exit(error.details.exitCode);
        if (error.name === 'RefusedError') {
            process.stderr.write(`❌ ${error.message}\n`);
            process.exit(1);
        }
        process.stderr.write(`❌ Unexpected: ${error.message}\n`);
        process.exit(1);
    });
    try {
        await handle.open();
    }
    catch (error) {
        await explainAppStop(error);
        if (error.code === 'address_in_use')
            exitInUse(error.details);
        switch (error.code) {
            case 'control_plane_connect_failed':
                process.stderr.write(`Tunnel command failed: ${error.message}\n`);
                break;
            case 'udp_relay_unavailable':
                process.stderr.write(`❌ ${error.message}\n`);
                break;
            case 'assignment_failed':
                process.stderr.write(`❌ Tunnel assignment failed: ${error.message}\n`);
                break;
            case 'tunnel_connect_failed':
                process.stderr.write(`❌ Tunnel connection failed: ${error.message}\n`);
                break;
            default: process.stderr.write(`❌ Unexpected: ${error?.message || String(error)}\n`);
        }
        process.exit(1);
    }
    const assignment = handle.assignment;
    if (assignment.portMoved?.from)
        process.stdout.write(`Port ${assignment.portMoved.port} moved from ${assignment.portMoved.from} to ${assignment.portMoved.to}.\n`);
    process.stdout.write(`🔌 UDP tunnel active (ready for datagrams)\n`);
    process.stdout.write(`   App target: ${targetHost}:${targetPort}\n`);
    if (assignment.fqdn) {
        process.stdout.write(`   Your UDP server is available at:\n`);
        process.stdout.write(`   ${assignment.fqdn}\n`);
        if (assignment.publicPort) {
            process.stdout.write(`   ${assignment.fqdn}:${assignment.publicPort}\n`);
        }
    }
    else if (assignment.publicPort) {
        process.stdout.write(`   Public port: ${assignment.publicPort}\n`);
    }
    tellShare(shareState, 'udp', targetPort, assignment?.quickpassSlug, assignment?.fqdn, assignment?.publicPort);
    const logLevel = (process.env.ASYX_LOG_LEVEL || process.env.LOG_LEVEL || 'warn').toLowerCase();
    if (logLevel === 'info' || logLevel === 'debug') {
        process.stdout.write(`   Relay: ${assignment.relayId}\n`);
        const leaseMinutes = Math.floor(assignment.leaseMs / 60000);
        process.stdout.write(`   Lease window: ${leaseMinutes} minutes\n`);
    }
    process.stdout.write(`   Press Ctrl+C to stop\n`);
    let shuttingDown = false;
    const onSig = async (sig) => {
        if (shuttingDown)
            return;
        shuttingDown = true;
        logger.info("cli.signal.shutdown", { sig });
        process.stdout.write(`\nsignal ${sig} — shutting down…\n`);
        const killer = setTimeout(() => {
            logger.error("tunnel.close.timeout", {});
            process.stderr.write("tunnel.close() timed out; forcing exit\n");
            process.exit(0);
        }, 3000);
        try {
            await handle.close();
        }
        catch (e) {
            logger.debug('tunnel.shutdown.error', { error: e.message });
        }
        clearTimeout(killer);
        process.exit(0);
    };
    process.once("SIGINT", onSig);
    process.once("SIGTERM", onSig);
    await new Promise(() => { });
}
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
export function httpLiveLines(assignment, localPort) {
    const publicHost = typeof assignment?.fqdn === 'string' && assignment.fqdn.trim() ? assignment.fqdn.trim() : null;
    return publicHost
        ? `🌐 Tunnel live at https://${publicHost}\n   Forwarding to http://localhost:${localPort}\n`
        : `🌐 Tunnel live at http://localhost:${localPort}\n`;
}
export function httpLiveJson(assignment, localPort) {
    const publicHost = typeof assignment?.fqdn === 'string' && assignment.fqdn.trim() ? assignment.fqdn.trim() : null;
    return JSON.stringify({ event: 'live', kind: 'http', url: publicHost ? `https://${publicHost}` : null, hostname: publicHost, localPort }) + '\n';
}
function shareGroup(group) {
    if (typeof group !== 'string')
        return null;
    const name = group.trim();
    return name ? name : null;
}
function shareHost(host) {
    if (typeof host !== 'string')
        return '';
    return host.trim();
}
export function shareLines({ kind, port, group, host, publicPort, json = false }) {
    if (json)
        return '';
    const named = kind === 'http' ? shareGroup(group) : null;
    const only = `Sharing only port ${port} on this computer. No other port is shared through this tunnel.`;
    const name = shareHost(host);
    const who = kind === 'http'
        ? (named
            ? `Only members of "${named}" can open your app.`
            : `Anyone with the link can open your app. To limit who can, use QuickPass.`)
        : (name
            ? `Anyone with the address ${name}:${publicPort} can connect to your service. Make sure it asks for a login.`
            : `Anyone with the public port above can connect to your service. Make sure it asks for a login.`);
    return `${only}\n${who}\n`;
}
export function shareLinesAgain(previousGroup, nextGroup) {
    return shareGroup(previousGroup) !== shareGroup(nextGroup);
}
function writeShare(kind, port, group, host, publicPort) {
    const text = shareLines({ kind, port, group, host, publicPort, json: tunnelOutput.json === true });
    if (text)
        process.stdout.write(text);
}
function tellShare(state, kind, port, group, host, publicPort) {
    state.group = shareGroup(group);
    state.told = true;
    writeShare(kind, port, group, host, publicPort);
}
function noteShareReopen(state, kind, port, group, host, publicPort) {
    if (!state.told || !shareLinesAgain(state.group, group))
        return;
    state.group = shareGroup(group);
    writeShare(kind, port, group, host, publicPort);
}
export function minecraftMoveLine(portMoved) {
    const m = portMoved?.minecraft;
    if (!portMoved?.from || !m)
        return '';
    const to = portMoved.toHostname || portMoved.to;
    const from = portMoved.fromHostname || portMoved.from;
    switch (m.status) {
        case 'moved': return `Minecraft players now find it at ${to}. For a few minutes ${from} may still lead there.\n`;
        case 'kept_existing': return `${to} already points Minecraft players at port ${m.existingPort}, so that stays. The Minecraft record for port ${portMoved.port} under ${from} was removed.\n`;
        case 'pending': return `The Minecraft record is not updated yet; it follows within a few minutes.\n`;
        case 'not_updated': return `The Minecraft record for port ${portMoved.port} could not be moved to ${to}. Players can still connect with ${to}:${portMoved.port}.\n`;
        default: return '';
    }
}
