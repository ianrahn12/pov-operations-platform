# Trusted Business Logic Assurance

This workflow uses ephemeral GitHub-hosted Ubuntu. It is distinct from required
Node 22 checks and automatic Droid PR Security Review. The deterministic job
does not use secrets. Green deterministic checks or a skipped advisory job do
not prove that Droid ran.

## Owner activation, after explicit approval

1. Verify the exact private repository still requires reviewed PRs and successful
   required Node 22 checks on `main`. Verify there are no bypasses of those
   requirements for the assurance release. `github.ref_protected` is an additional
   check, not evidence that the required protection policy is configured.
2. Create the dedicated environment `trusted-business-logic-assurance`, restricted
   to the exact `main` branch, with owner-controlled deployment approval. Store a
   restricted Factory key there only as `POV_ASSURANCE_FACTORY_API_KEY`. Do not
   set a repository or organization secret of that name. Do not grant credentials
   for GitHub writes, PurpleSuite, Railway, another model provider, or a real
   workspace. Existing PR review uses its own configuration.
3. Verify these controls before an authorized merge that would trigger the
   workflow. If the repository cannot enforce the `main`-only environment and
   required review/check rules, do not supply the key. Use the owner's
   environment approval for each run. The job checks the pinned CLI version and
   required flags on Linux before giving the key to the Droid step only.

The MVP does not configure **network-level egress restriction**; that is a
Phase 2 hardening item. The MVP uses fixture/mocked tests, a sanitized synthetic
snapshot, no live data or provider credentials, and a Droid tool allowlist of
`Read`, `Glob` and `Grep`, with no shell or network tools. These controls do not
claim that the runner itself has a Factory-only network path.

See [Factory locked-down CLI setup](https://docs.factory.com/droid-exec/ci-and-locked-down-environments).

## Evidence to retain

Observe the protected-main push following an authorized reviewed merge. Then
observe a separate manual dispatch on protected `main`, at the same SHA if
possible. For each, capture the run link, trigger, ref, SHA, pinned CLI version,
deterministic test count, Droid exit/result and sanitized case rows. Verify that
the advisory step actually ran; a missing key, canceled/blocked job or invalid
result does not count. A valid `finding` or `insufficient evidence` is not a
deterministic test failure. Review cited code and tests directly. There is no
PR comment, raw transcript upload or source mutation from this workflow.
