import { runDemoSetup } from "../src/demo/runtime.ts";

try {
  const result = await runDemoSetup(process.env, process.argv.slice(2));
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error(
    error instanceof Error && error.name === "DemoSetupError"
      ? error.message
      : "Demo setup failed. Existing data was not reset. Inspect the disposable workspace before retrying.",
  );
  process.exitCode = 1;
}
