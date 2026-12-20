import { existsSync, copyFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const steps = [
  { name: "install", cmd: "npm", args: ["ci", "--no-audit", "--no-fund"] },
  { name: "build", cmd: "npm", args: ["run", "build"] },
  { name: "test", cmd: "npm", args: ["run", "test"] },
];

if (!existsSync(".env") && existsSync(".env.example")) {
  copyFileSync(".env.example", ".env");
  console.log("Created .env from .env.example. Fill the secret values before running the app.");
}

for (const step of steps) {
  console.log(`\n== ${step.name} ==`);
  const result = spawnSync(step.cmd, step.args, { stdio: "inherit", shell: true });
  if (result.status !== 0) {
    console.error(`Step "${step.name}" failed with code ${result.status}.`);
    process.exit(result.status ?? 1);
  }
}

const requiredForFull = [
  "DATABASE_URL",
  "GEMINI_API_KEY",
  "HF_TOKEN",
  "RESEND_API_KEY",
  "WHATSAPP_ACCESS_TOKEN",
  "WHATSAPP_PHONE_NUMBER_ID",
  "FREELANCER_ACCESS_TOKEN",
];

const missing = requiredForFull.filter((name) => !process.env[name]);
console.log("\n== env check ==");
if (missing.length === 0) {
  console.log("All full-feature env vars are set.");
} else {
  console.log("Missing (app still runs in degraded mode):");
  for (const name of missing) console.log(`  - ${name}`);
  console.log("Set them in .env or Freebuff Settings -> Project settings -> Secrets.");
}
console.log("\nSetup complete.");