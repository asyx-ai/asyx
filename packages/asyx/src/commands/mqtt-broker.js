import { AwsIotTransport } from "@asyx/mqtt-broker-aws";
import { controlWildcard } from "@asyx/mqtt-client";
import { brokerTls } from "../lib/keys.js";
export default async function mqttBroker() {
    const subcommand = process.argv[4];
    if (!subcommand || subcommand === "help") {
        console.log("MQTT Broker Commands:\n  asyx mqtt broker:probe   Probe AWS IoT Core configuration");
        process.exit(0);
    }
    if (subcommand === "probe") {
        await probe();
    }
    else {
        console.log(`Unknown broker subcommand: ${subcommand}`);
        process.exit(1);
    }
}
async function probe() {
    try {
        console.log("🔍 Probing AWS IoT Core configuration...");
        const transport = new AwsIotTransport(undefined, brokerTls);
        await transport.connect({ clientId: "dummy" });
        const config = transport.getConfig();
        if (!config) {
            throw new Error("Failed to load configuration");
        }
        console.log("\n📋 Configuration:");
        console.log(`  Endpoint: ${config.endpoint}`);
        console.log(`  Region: ${config.region}`);
        console.log(`  Client ID: ${config.clientId}`);
        const topic = controlWildcard(config.clientId);
        console.log(`\n📡 Control Topic:`);
        console.log(`  ${topic}`);
        console.log("\n✅ Configuration valid (dry-run mode)");
    }
    catch (error) {
        console.error("❌ Configuration error:", error.message);
        console.log("\n💡 Setup instructions:");
        console.log("  export ASYX_MQTT_ENDPOINT='your-endpoint.iot.region.amazonaws.com'");
        console.log("  export AWS_REGION='us-east-1'");
        console.log("  export ASYX_CLIENT_ID='cli_ABC123DEF456'");
        process.exit(1);
    }
}
