import type { PersonaRole } from "../../src/contracts/session.ts";

export function roleLandingPath(role: PersonaRole): string {
  return {
    executive: "/reporting",
    manager: "/team-workspace",
    se: "/my-workspace",
    admin: "/integrations",
  }[role];
}

// A root URL with a query is a saved, filtered My workspace link from before
// role landings existed, so only a bare root gets the role default.
export function entryDestination(
  path: string,
  search: string,
  role: PersonaRole,
): string | null {
  const bareRoot =
    (path === "" || path === "/") && (search === "" || search === "?");
  return bareRoot ? roleLandingPath(role) : null;
}
