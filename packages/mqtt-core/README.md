# @asyx/mqtt-core

Broker-agnostic MQTT core for Asyx client code: transport contracts, policy guards, jitter backoff, and an in-memory transport for tests. No broker endpoints or topic strings are included.

## Install
```bash
npm i @asyx/mqtt-core
```

## Build & Test
```bash
npm run build
npm test
```

## Exports
- `Transport`, `MqttCore`
- `Policy`, `AllowAllPolicy`
- `TopicMap` (interface only)
- `nextDelayMs` (backoff)
- `MemoryTransport` (testing)
