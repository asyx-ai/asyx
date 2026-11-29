import open from "open";
import chalk from "chalk";
export async function startPairing(deviceCode) {
    const claimUrl = `https://www.asyx.ai/console/tunnel?code=${encodeURIComponent(deviceCode)}`;
    console.log(chalk.gray(`Preparing browser for pairing...`));
    try {
        await open(claimUrl);
        console.log(chalk.green("✅ Opening your default browser to complete pairing..."));
    }
    catch (err) {
        console.log(chalk.yellow("⚠️ Could not open your browser automatically."));
        console.log(`Please visit:\n${chalk.cyan(claimUrl)}`);
    }
}
