import {
  reportMultiselects,
  type ReportOption,
  type ReportResponse,
} from "../../src/contracts/reporting.ts";

export function reportFilterChoices(
  choices: ReportOption[],
  selected: string[],
): ReportOption[] {
  return [
    ...choices,
    ...selected
      .filter((id) => !choices.some((choice) => choice.id === id))
      .map((id) => ({ id, label: "Unavailable selection" })),
  ];
}

export function appliedReportSelections(
  report: Pick<ReportResponse, "filters" | "group">,
) {
  return (
    Number(Boolean(report.filters.from)) +
    Number(Boolean(report.filters.to)) +
    Number(report.group !== "team") +
    reportMultiselects.reduce(
      (count, dimension) => count + (report.filters[dimension]?.length ?? 0),
      0,
    )
  );
}
