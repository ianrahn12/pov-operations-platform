# Factory Agent Readiness baseline and reassessment

Factory `/readiness-report` ran with Droid CLI 1.36.1 on clean clones of two published main commits. The counts below describe the 84 criteria in each report, not an overall readiness tier.

| Assessment | Audited commit | Passed | Gaps | Skipped | Factory storage |
| --- | --- | ---: | ---: | ---: | --- |
| Bootstrap | `ac61ceccdfe24dc7b0c9ea7c1c54f656d107388a` | 22 | 50 | 12 | Upload acknowledged |
| Reassessment after PR #1 | `cf248ae2d7726d5710a58b53ef733253e19cfad8` | 27 | 45 | 12 | No upload receipt observed |

Five criteria moved from 0/1 to 1/1: branch protection, fast CI feedback, lint configuration, formatting, and dead-code detection through Biome's unused import and variable checks. No other scores changed.

## GitHub publication and checks

- On 2026-12-19 UTC, GitHub confirmed the bootstrap SHA on private main. The first assessment found main unprotected, with no automated CI or PR review.
- PR #1, “Add Agent Readiness checks,” merged on 2026-12-20 UTC under the approved one-time manual bootstrap exception. GitHub and synchronized local main matched the reassessment SHA. The repository stayed private and preserved its history.
- PR #1's Linux Node 22 CI (run `50564128353`) passed lockfile install, TypeScript, all 9 offline tests, the production build, Biome lint, and the format check. CI on the merged main commit (run `50566284537`) also passed.
- Main was verified to require a PR and an up-to-date **Node 22 checks** result. Protection applies to administrators and blocks force pushes and branch deletion.

## Droid review and remaining gaps

- PR #1's security workflow (run `50564128446`) finished green but skipped review with `Workflow not found on default branch`. It posted no review or findings. At reassessment, main had workflows for shallow automatic security review and on-demand PR replies. Automatic general review remained off.
- At reassessment, automated PR review and automated security review still scored 0/1 because a posted review had not been observed. Automated secret scanning and test coverage thresholds also remained gaps.
- The readiness evaluator skipped `unit_tests_runnable` in both reports. The separate Linux CI run did execute the tests and passed all 9.

See the [panel evidence index](evidence-index.md) for other MVP milestones and their verification status.
