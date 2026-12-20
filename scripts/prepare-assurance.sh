#!/usr/bin/env bash
set -euo pipefail
umask 077

[[ "$GITHUB_SHA" =~ ^[a-f0-9]{40}$ && "$(git rev-parse HEAD)" == "$GITHUB_SHA" ]]
[[ "$PASSED_TESTS" =~ ^[1-9][0-9]*$ ]]
home="$(mktemp -d "$RUNNER_TEMP/assurance.XXXXXXXX")"
evidence="$home/evidence"
mkdir "$evidence"
# Export reviewed inputs only; a normal checkout exposes project settings and unrelated files.
git archive --format=tar "$GITHUB_SHA" -- \
  src/application/registry.ts src/application/reporting.ts \
  src/application/registry-alerts.ts src/application/source-reconciliation.ts \
  src/application/workspace-sources.ts src/authorization/policy.ts \
  src/db/source-requirements.ts src/domain/registry-health.ts \
  src/domain/reporting-cohorts.ts src/web/workspace.ts src/web/sources.ts \
  test/reporting.test.ts test/reporting-fixture.ts test/registry-health.test.ts \
  test/walking-skeleton.test.ts test/workspace-sources.test.ts \
  test/purple-adapters.test.ts | tar -xf - -C "$evidence"
if find "$evidence" -type l -print -quit | grep -q .; then
  echo 'Unexpected symlink in assurance inputs.' >&2
  exit 1
fi
{
  printf '# Deterministic evidence\n\nReviewed commit: %s\n' "$GITHUB_SHA"
  printf 'Node 22 offline/mocked repository tests: %s passed.\n' "$PASSED_TESTS"
  printf 'This is a suite outcome, not proof for any individual assurance claim.\n'
} > "$evidence/deterministic.md"
git show "$GITHUB_SHA:docs/qa/reconciliation-assurance.md" > "$evidence/prompt.md"
printf '{"disableAllHooks":true}\n' > "$home/settings.json"
printf 'ASSURANCE_HOME=%s\nASSURANCE_EVIDENCE=%s\n' "$home" "$evidence" >> "$GITHUB_ENV"
