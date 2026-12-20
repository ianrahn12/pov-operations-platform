// Legacy team identities and affiliations stay intact; only read labels change.
export const teamDisplayNameSql = `CASE t.id
  WHEN 'fixture-team-dispatch' THEN 'Moveworks'
  WHEN 'fixture-team-observatory' THEN 'Core'
  ELSE t.name END`;

const generatedPovLabels = [
  [
    "fixture-pov-lantern",
    "Lantern Dispatch evaluation",
    "Lantern Moveworks evaluation",
  ],
  [
    "fixture-pov-lantern",
    "Compact demo · Dispatch healthy active",
    "Moveworks healthy active",
  ],
  [
    "discovered:labs:fixture-grant-kite-a",
    "Compact demo · Observatory Technical Win (CRM won)",
    "Core Technical Win (CRM won)",
  ],
  [
    "discovered:labs:fixture-grant-kite-b",
    "Compact demo · Observatory active at risk",
    "Core active at risk",
  ],
  [
    "discovered:labs:compact-demo-orbit-grant-v1",
    "Compact demo · Mill Technical Win (CRM lost)",
    "Mill Technical Win (CRM lost)",
  ],
  [
    "compact-demo:lantern-technical-win-v1",
    "Compact demo · Dispatch Technical Win (CRM pending)",
    "Moveworks Technical Win (CRM pending)",
  ],
  [
    "compact-demo:lantern-technical-loss-v1",
    "Compact demo · Dispatch Technical Loss",
    "Moveworks Technical Loss",
  ],
] as const;

export function povDisplayNameSql(alias: "p" | "v" = "p") {
  return `CASE ${generatedPovLabels
    .map(
      ([id, original, label]) =>
        `WHEN ${alias}.id = '${id}' AND ${alias}.name = '${original}' THEN '${label}'`,
    )
    .join(" ")} ELSE ${alias}.name END`;
}
