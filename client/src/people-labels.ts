import type { StaffingCandidate } from "../../src/contracts/registry.ts";

export function personLabel(
  person: Pick<StaffingCandidate, "name" | "practice"> & {
    teamName?: string | null;
  },
) {
  return [
    person.name,
    person.teamName && `Team: ${person.teamName}`,
    person.practice &&
      person.practice !== person.teamName &&
      `Practice: ${person.practice}`,
  ]
    .filter(Boolean)
    .join(" · ");
}
