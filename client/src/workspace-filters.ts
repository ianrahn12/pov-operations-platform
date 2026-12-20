import type {
  OperationsWorkspace,
  RegistryRow,
} from "../../src/contracts/registry.ts";

export function filterWorkspaceRows(
  rows: RegistryRow[],
  relationships: Pick<OperationsWorkspace, "owned" | "collaborating">,
  filters: {
    query: string;
    lifecycle: string;
    type: string;
    health: string;
    view: string;
  },
) {
  const relationship =
    filters.view === "primary"
      ? new Set(relationships.owned.map(({ povId }) => povId))
      : filters.view === "contributor"
        ? new Set(relationships.collaborating.map(({ povId }) => povId))
        : null;
  const search = filters.query.trim().toLowerCase();
  return rows.filter(
    (row) =>
      (!relationship || relationship.has(row.povId)) &&
      (!filters.lifecycle || row.lifecycle === filters.lifecycle) &&
      (!filters.type || row.type === filters.type) &&
      (!filters.health || row.health === filters.health) &&
      (!search ||
        [
          row.name,
          row.accountName,
          row.opportunityName,
          row.primeSeName,
          row.teamName,
          ...row.productNames,
        ].some((value) => value?.toLowerCase().includes(search))),
  );
}
