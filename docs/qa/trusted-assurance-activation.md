# Trusted Business Logic Assurance

This workflow is inactive by default. It is distinct from required Node 22 checks
and automatic Droid PR Security Review. The deterministic job can run without an
assurance key; green deterministic checks or a skipped advisory job do not prove
that Droid ran.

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
3. Provision a one-job ephemeral, unprivileged glibc Linux x64 runner, in
   `pov-assurance-restricted` with label `pov-assurance-linux-x64`. Restrict the
   group to this repository and the assurance workflow on `main`; do not share
   it with PRs, forks or unrelated jobs. Before adding a key, prove the locked CLI
   installs from the approved registry, all required flags exist, and the
   restricted process boundary works on that exact image.
4. The image/network owner must supply the root-owned, non-writable executable
   `/usr/local/libexec/pov-assurance-guard`. The workflow calls `verify` without
   credentials and `run -- <program> <args...>` for Droid. `verify` must fail if
   the enforced restricted runtime policy is absent or ineffective. `run` must
   repeat that check and run the process and its descendants under the policy,
   preserving the narrowly passed environment and returning the command's exit
   status. The runtime should see only the reviewed snapshot, its clean writable
   state and the runtime files needed to execute, not the full checkout or
   runner home. It may reach only the organization's approved Factory
   HTTPS hosts (and infrastructure required to resolve them). Keep GitHub and
   package registry access outside the Droid process boundary, for checkout and
   installation only. Verify default-deny enforcement, including direct IP,
   IPv6, alternate DNS, proxies and inherited credentials. Do not probe live
   PurpleSuite or Railway to test denial. The policy is independently managed
   on the runner; a label, permissive proxy or script that just exits zero is
   not a guard. Discard the runner and filesystem after each job.
5. Only after these checks set the repository variable
   `POV_ASSURANCE_ACTIVATION=verified-restricted-runner-v1`. Remove the variable
   if any prerequisite becomes uncertain. Do not enable a broadly networked
   runner as a fallback. Use the owner's environment approval for each run.

See [Factory locked-down CLI setup](https://docs.factory.com/droid-exec/ci-and-locked-down-environments)
and the [Factory outbound network allowlist](https://docs.factory.com/enterprise/network-and-deployment#outbound-network-allowlist).

## Evidence to retain

Observe the protected-main push following an authorized reviewed merge. Then
observe a separate manual dispatch on protected `main`, at the same SHA if
possible. For each, capture the run link, trigger, ref, SHA, pinned CLI version,
deterministic test count, Droid exit/result and sanitized case rows. Verify that
the advisory step actually ran; a missing key, canceled/blocked job or invalid
result does not count. A valid `finding` or `insufficient evidence` is not a
deterministic test failure. Review cited code and tests directly. There is no
PR comment, raw transcript upload or source mutation from this workflow.
