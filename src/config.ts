import { readFileSync } from "node:fs";
import { isIP } from "node:net";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

const localEnvPath = fileURLToPath(new URL("../.env", import.meta.url));
const purpleSuiteBaseUrl = "https://marketplace.moveworks.com/api/purple-suite";

export type SourceMode = "offline" | "hybrid";

type ServerConfig = {
  host: string;
  port: number;
  databasePath: string;
} & (
  | { sourceMode: "offline" }
  | {
      sourceMode: "hybrid";
      purpleSuite: { baseUrl: string; instanceId: string; apiToken: string };
    }
);

export class ConfigurationError extends Error {}

function readLocalEnvironment(path: string): NodeJS.ProcessEnv {
  try {
    return parseEnv(readFileSync(path, "utf8"));
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT")
      return {};
    throw new ConfigurationError(
      "Could not load the local .env file. Check that it is readable.",
    );
  }
}

export function loadServerConfig(
  environment: NodeJS.ProcessEnv = process.env,
  envFile = localEnvPath,
): ServerConfig {
  const testing = environment.NODE_ENV === "test";
  const local = testing ? {} : readLocalEnvironment(envFile);
  const get = (name: string) => environment[name] ?? local[name];
  const sourceMode = testing ? "offline" : (get("SOURCE_MODE") ?? "offline");
  if (sourceMode !== "offline" && sourceMode !== "hybrid") {
    throw new ConfigurationError("SOURCE_MODE must be offline or hybrid.");
  }

  const host = get("HOST") ?? "127.0.0.1";
  if (!isIP(host) && !/^[a-z0-9][a-z0-9.-]*$/i.test(host)) {
    throw new ConfigurationError("HOST must be an IP address or hostname.");
  }
  const portValue = get("PORT") ?? "3000";
  const port = Number(portValue);
  if (!/^\d+$/.test(portValue) || !Number.isInteger(port) || port > 65535) {
    throw new ConfigurationError("PORT must be an integer from 0 to 65535.");
  }

  const filename =
    sourceMode === "offline" ? "pov.sqlite" : "pov-hybrid.sqlite";
  const databasePath =
    get("DB_PATH") ||
    fileURLToPath(new URL(`../.data/${filename}`, import.meta.url));
  if (/[\0\r\n]/.test(databasePath)) {
    throw new ConfigurationError("DB_PATH must be a valid SQLite file path.");
  }
  const server = { host, port, databasePath };
  if (sourceMode === "offline") return { ...server, sourceMode };

  const baseUrl = get("PURPLESUITE_API_BASE_URL") ?? purpleSuiteBaseUrl;
  if (baseUrl !== purpleSuiteBaseUrl && baseUrl !== `${purpleSuiteBaseUrl}/`) {
    throw new ConfigurationError(
      "PURPLESUITE_API_BASE_URL must be the verified PurpleSuite HTTPS API base URL.",
    );
  }
  const instanceId = get("PURPLESUITE_INSTANCE_ID");
  if (!instanceId) {
    throw new ConfigurationError(
      "PURPLESUITE_INSTANCE_ID is required in hybrid mode.",
    );
  }
  if (
    !/^[a-z0-9._-]{1,1500}$/i.test(instanceId) ||
    instanceId === "." ||
    instanceId === ".."
  ) {
    throw new ConfigurationError(
      "PURPLESUITE_INSTANCE_ID must be a valid instance identifier.",
    );
  }
  const apiToken = get("PURPLESUITE_API_TOKEN");
  if (!apiToken) {
    throw new ConfigurationError(
      "PURPLESUITE_API_TOKEN is required in hybrid mode.",
    );
  }
  if (!/^[a-z0-9._~+/-]+=*$/i.test(apiToken)) {
    throw new ConfigurationError(
      "PURPLESUITE_API_TOKEN must be a bare token without whitespace.",
    );
  }
  return {
    ...server,
    sourceMode,
    purpleSuite: { baseUrl: purpleSuiteBaseUrl, instanceId, apiToken },
  };
}
