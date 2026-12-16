import * as assignmentState from "../../state/assignment.js";
import { checkedRelayAddress } from "../../lib/relay-address.js";
import logger from "../../lib/logger.js";
import { RefusedError } from "../../errors.js";
export const FATAL_REJECT_CODES = new Set([
    'invalid_secgroup', 'tcp_port_out_of_block', 'tcp_port_already_in_use', 'tcp_port_block_exhausted_for_tenant',
    'tcp_port_block_exhausted', 'tcp_port_capacity_exhausted', 'tenant_tcp_lease_limit_reached',
    'no_tunnel_plan', 'protocol_not_in_plan',
    'tunnel_off',
    'quickpass_required', 'quickpass_group_mismatch',
]);
let openRejectReporter = null;
let replacedReporter = null;
export function setReplacedReporter(fn) { replacedReporter = fn; }
export function setOpenRejectReporter(fn) { openRejectReporter = fn; }
function formatLeaseDuration(ms) {
    const totalMinutes = Math.floor(ms / 60000);
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    if (hours > 0 && minutes > 0) {
        return `${hours}h ${minutes}m`;
    }
    else if (hours > 0) {
        return `${hours}h`;
    }
    else {
        return `${minutes}m`;
    }
}
const registry = {
    async setup_required(e) {
        const reason = e.data?.reason ? ` (${e.data.reason})` : "";
        const err = (new Error(`Please run "asyx setup"${reason}`));
        err.code = "SETUP_REQUIRED";
        throw err;
    },
    async open_ack(e) {
        const instanceId = e._instanceId;
        const instanceContext = e._instanceContext;
        if (!instanceId || !instanceContext) {
            logger.warn('open_ack.unknown_instance', {
                requestId: e.requestId,
                instanceId: e.instanceId || e.data?.instanceId || null,
                leaseId: e.correlationId || e.data?.leaseId || null,
                note: 'Event dropped - no matching instance context'
            });
            return;
        }
        let data = e.data;
        if (data.jwt && !data.assignment) {
            data = {
                relayId: data.relayId,
                leaseMs: data.leaseMs,
                assignment: {
                    jwt: data.jwt,
                    fqdn: 'relay.customer.example',
                    proto: 'wss',
                    path: '/agent'
                }
            };
        }
        const quickpassSlug = data.quickpass?.slug || null;
        if (quickpassSlug) {
            logger.info("qp.enabled", {
                group: quickpassSlug,
                instanceId,
                tunnelType: instanceContext.tunnelType
            });
        }
        const proto = data.assignment?.proto || 'wss';
        const fqdn = data.assignment?.fqdn || data.fqdn || 'relay.unknown';
        const isTcpTunnel = (data.assignment?.publicPort !== undefined ||
            data.assignment?.proto === 'tcp' ||
            data.publicPort !== undefined) &&
            data.assignment?.tunnelMode !== 'udpWs-v1' &&
            data.assignment?.protocol !== 'udp';
        const isUdpTunnel = data.assignment?.tunnelMode === 'udpWs-v1' ||
            data.assignment?.protocol === 'udp' ||
            instanceContext.tunnelType === 'udp';
        let path;
        if (isUdpTunnel) {
            path = '/udp';
        }
        else if (isTcpTunnel) {
            path = '/tcp';
        }
        else {
            path = data.assignment?.path || '/agent';
        }
        let url;
        try {
            url = checkedRelayAddress(`${proto}://${fqdn}${path}`);
        }
        catch (err) {
            logger.warn('open_ack.relay_address_refused', { requestId: e.requestId, instanceId, tunnelType: instanceContext.tunnelType, error: err.message, ...err.details });
            assignmentState.refuseAssignment(e.requestId, err);
            return;
        }
        if (!data.assignment?.proto || !data.assignment?.fqdn || !data.assignment?.path) {
            logger.warn('open_ack.relay_url_fallback', {
                requestId: e.requestId,
                instanceId,
                tunnelType: instanceContext.tunnelType,
                proto: data.assignment?.proto || 'missing',
                fqdn: data.assignment?.fqdn || 'missing',
                path: data.assignment?.path || 'missing',
                constructedUrl: url
            });
        }
        const leaseId = e.correlationId || data.leaseId || data.assignment?.leaseId || null;
        logger.debug("open_ack.lease_id", {
            requestId: e.requestId,
            instanceId,
            leaseId,
            tunnelType: instanceContext.tunnelType
        });
        const existingAssignment = instanceContext.getAssignment(instanceId);
        const isRefresh = existingAssignment !== null;
        const tcpAliasFqdn = data.assignment?.tcpAliasFqdn || data.tcpAliasFqdn || null;
        const publicPort = data.assignment?.publicPort || data.publicPort || null;
        const srvProvisioned = data.assignment?.srvProvisioned === true;
        const srvFqdn = data.assignment?.srvFqdn || null;
        const warnings = data.warnings || data.assignment?.warnings || [];
        const jwt = data.assignment?.jwt || data.jwt || null;
        if (!jwt) {
            logger.error('open_ack.missing_jwt', {
                requestId: e.requestId,
                instanceId,
                tunnelType: instanceContext.tunnelType,
                hasAssignment: !!data.assignment,
                hasDataJwt: !!data.jwt
            });
            throw new Error('Missing JWT in assignment');
        }
        const tunnelMode = data.assignment?.tunnelMode || data.tunnelMode || null;
        const protocol = data.assignment?.protocol || data.protocol || null;
        const assignmentJwt = data.assignment?.assignmentJwt || data.assignmentJwt || jwt;
        instanceContext.setAssignment(instanceId, {
            requestId: e.requestId,
            relayId: data.relayId,
            relayUrl: url,
            jwt: assignmentJwt,
            assignmentJwt: assignmentJwt,
            leaseMs: data.leaseMs,
            leaseId,
            quickpassSlug,
            tcpAliasFqdn,
            publicPort,
            fqdn,
            srvProvisioned,
            srvFqdn,
            warnings,
            tunnelMode,
            protocol,
            portMoved: data.portMoved || null
        });
        logger.debug("open_ack.assignment_stored", {
            requestId: e.requestId,
            instanceId,
            leaseId,
            tunnelType: instanceContext.tunnelType,
            isRefresh,
            quickpassSlug,
            tcpAliasFqdn,
            publicPort,
            hasWarnings: warnings.length > 0
        });
        if (warnings.includes('TCP_ALIAS_UNAVAILABLE') || warnings.some(w => w.code === 'TCP_ALIAS_UNAVAILABLE')) {
            logger.warn('tcp.alias.unavailable', {
                requestId: e.requestId,
                instanceId,
                tunnelType: instanceContext.tunnelType,
                fqdn,
                publicPort
            });
        }
    },
    async open_reject(e) {
        const d = e.data || {};
        const instanceId = e._instanceId || null;
        if (instanceId) {
            try {
                const { clearExpectedRequestId } = await import("../../state/instance-registry.js");
                clearExpectedRequestId(instanceId);
            }
            catch (err) {
            }
        }
        const code = String(d.reason || 'refused').toLowerCase();
        if (code === 'address_in_use' && e.requestId) {
            const { rejectAssignment } = await import('../../state/assignment.js');
            if (rejectAssignment(e.requestId, new RefusedError('address_in_use', 'a live tunnel of this kind already serves this address', { details: d })))
                return;
        }
        if (code === 'lease_closed' && e.requestId) {
            const { rejectAssignment } = await import('../../state/assignment.js');
            const err = new RefusedError('lease_closed', 'the lease was closed', { details: d });
            (err).code = 'LEASE_CLOSED';
            if (rejectAssignment(e.requestId, err))
                return;
        }
        const report = { code, reason: d.reason, fatal: FATAL_REJECT_CODES.has(code), data: d, instanceId };
        if (openRejectReporter) {
            await openRejectReporter(report);
            return;
        }
        if (report.fatal) {
            const err = new RefusedError(code, `coordinator refused the open: ${d.reason}${typeof d.message === 'string' && d.message ? `: ${d.message}` : ''}`, { details: d });
            if (e.requestId) {
                const { rejectAssignment } = await import('../../state/assignment.js');
                if (rejectAssignment(e.requestId, err))
                    return;
            }
            throw err;
        }
    },
    async replaced(e) {
        const d = e.data || {};
        const ctx = e._instanceContext;
        const mine = ctx?.getAssignment?.(e._instanceId);
        if (!d.leaseId || mine?.leaseId !== d.leaseId)
            return;
        const report = { code: 'replaced', at: d.at || null, by: d.by || null, kind: d.kind || null, hostname: d.hostname || null, instanceId: e._instanceId || null };
        if (replacedReporter) {
            await replacedReporter(report);
            return;
        }
        const err = (new Error('this tunnel was taken over by a newer tunnel for the same address'));
        err.code = 'ERROR_REPLACED';
        err.details = report;
        throw err;
    },
    async error(e) {
        const d = e.data || {};
        const err = (new Error(d.msg || "Command failed"));
        err.code = `ERROR_${String(d.code || "UNKNOWN").toUpperCase()}`;
        throw err;
    },
};
export function getHandler(type) {
    return registry[type];
}
