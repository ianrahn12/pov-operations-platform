import type { PersonaRole } from "../../src/contracts/session.ts";

export function roleLandingPath(role: PersonaRole): string {
  return {
    executive: "/reporting",
    manager: "/team-workspace",
    se: "/my-workspace",
    admin: "/integrations",
  }[role];
}

export function entryDestination(
  path: string,
  role: PersonaRole,
): string | null {
  return path === "" || path === "/" ? roleLandingPath(role) : null;
}
