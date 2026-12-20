import { fileURLToPath } from "node:url";
import { loadServerConfig } from "../config.ts";
import { DemoSetupError } from "../application/demo-setup.ts";

export type DemoHostedStorageCheck = (
  environment: NodeJS.ProcessEnv,
  databasePath: string,
) => Promise<void>;

export const verifyDemoHostedStorage: DemoHostedStorageCheck = async (
  environment,
  databasePath,
) => {
  const configured = [
    "PERSISTENT_DATA_DIR",
    "RAILWAY_VOLUME_MOUNT_PATH",
    "RAILWAY_ENVIRONMENT_ID",
    "DEMO_ORIGIN",
    "DEMO_PASSWORD",
  ].some((key) => environment[key] !== undefined);
  if (
    !configured &&
    (environment.HOSTED_DEMO === undefined ||
      environment.HOSTED_DEMO === "false")
  )
    return;
  if (environment.HOSTED_DEMO !== "true")
    throw new DemoSetupError(
      "Hosted demo setup requires HOSTED_DEMO=true and verified persistent storage.",
    );
  try {
    const config = loadServerConfig(
      environment,
      fileURLToPath(new URL("./.no-dotenv", import.meta.url)),
    );
    if (!("hostedDemo" in config) || !config.hostedDemo)
      throw new Error("hosted_guard_not_composed");
    // The same startup validator must guard maintenance writes; absence is not permission to skip it.
    const storage = await import(
      new URL("../db/persistent-storage.ts", import.meta.url).href
    );
    if (typeof storage.verifyPersistentStorage !== "function")
      throw new Error("missing_validator");
    storage.verifyPersistentStorage(config.hostedDemo, databasePath);
  } catch {
    throw new DemoSetupError(
      "Hosted persistent storage/configuration could not be verified. Compose the hosted guard and use the mounted Offline DB_PATH.",
    );
  }
};
