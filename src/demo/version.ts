export const demoSetupVersion = "compact-offline-v1";
export const demoApplicationVersion = "0.1.0";

export const demoBuildVersion = {
  format: 1,
  applicationVersion: demoApplicationVersion,
  demoSetupVersion,
  hybridSetupVersion: "hybrid-walkthrough-v1",
};

export function matchesDemoBuild(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const build = value as Record<string, unknown>;
  return (
    build.format === demoBuildVersion.format &&
    build.applicationVersion === demoBuildVersion.applicationVersion &&
    build.demoSetupVersion === demoBuildVersion.demoSetupVersion
  );
}
