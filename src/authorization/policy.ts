export type Actor = {
  id: string;
  role: "se" | "manager" | "executive" | "admin";
  managedTeamIds: readonly string[];
};

export type PovAccessSubject = {
  teamId: string | null;
  primeSeId: string | null;
  contributorIds: readonly string[];
  closed: boolean;
  everAssigned: boolean;
};

export type PovReadAccess = "full" | "participation" | "none";

export function isAdministrator(actor: Actor): boolean {
  return actor.role === "admin";
}

function hasOrgRead(actor: Actor): boolean {
  return actor.role === "executive" || isAdministrator(actor);
}

function managesTeam(actor: Actor, teamId: string | null): boolean {
  return (
    actor.role === "manager" &&
    teamId !== null &&
    actor.managedTeamIds.includes(teamId)
  );
}

function isPrime(actor: Actor, pov: PovAccessSubject): boolean {
  return actor.role === "se" && pov.primeSeId === actor.id;
}

function isContributor(actor: Actor, pov: PovAccessSubject): boolean {
  return actor.role === "se" && pov.contributorIds.includes(actor.id);
}

export function povReadAccess(
  actor: Actor,
  pov: PovAccessSubject,
): PovReadAccess {
  if (
    hasOrgRead(actor) ||
    managesTeam(actor, pov.teamId) ||
    isPrime(actor, pov)
  )
    return "full";
  return isContributor(actor, pov) ? "participation" : "none";
}

export function canEditExecution(actor: Actor, pov: PovAccessSubject): boolean {
  return !pov.closed && isPrime(actor, pov);
}

export function canChangeStaffing(
  actor: Actor,
  pov: PovAccessSubject,
  nextTeamId: string,
): boolean {
  return (
    !pov.closed &&
    (isAdministrator(actor) ||
      (managesTeam(actor, pov.teamId) && managesTeam(actor, nextTeamId)))
  );
}

export function canRevokePovParticipation(
  actor: Actor,
  pov: PovAccessSubject,
): boolean {
  return isAdministrator(actor) || managesTeam(actor, pov.teamId);
}

export function canClosePov(
  actor: Actor,
  pov: PovAccessSubject,
  outcome: "technical_win" | "technical_loss" | "inconclusive" | "cancelled",
): boolean {
  if (pov.closed || pov.teamId === null) return false;
  if (pov.primeSeId !== null) return isPrime(actor, pov);
  return (
    outcome === "cancelled" &&
    !pov.everAssigned &&
    managesTeam(actor, pov.teamId)
  );
}

export function canResolvePovSource(
  actor: Actor,
  pov: PovAccessSubject,
): boolean {
  return (
    isAdministrator(actor) ||
    managesTeam(actor, pov.teamId) ||
    isPrime(actor, pov)
  );
}

export function canWriteEffort(
  actor: Actor,
  pov: PovAccessSubject,
  entrySeId: string,
): boolean {
  return (
    actor.id === entrySeId && (isPrime(actor, pov) || isContributor(actor, pov))
  );
}

export type CapturedAttribution = {
  teamId: string | null;
  seId: string | null;
};

export function canReadCapturedAttribution(
  actor: Actor,
  attribution: CapturedAttribution,
): boolean {
  return (
    hasOrgRead(actor) ||
    managesTeam(actor, attribution.teamId) ||
    (actor.role === "se" && attribution.seId === actor.id)
  );
}
