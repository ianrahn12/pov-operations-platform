import { HybridSetupError } from "../src/application/hybrid-mappings.ts";
import { runHybridSetup } from "../src/hybrid/runtime.ts";

try {
  console.log(
    JSON.stringify(await runHybridSetup(process.env, process.argv.slice(2))),
  );
} catch (error) {
  console.error(
    error instanceof HybridSetupError
      ? error.message
      : "Hybrid setup failed. No automatic reset was performed.",
  );
  process.exitCode = 1;
}
