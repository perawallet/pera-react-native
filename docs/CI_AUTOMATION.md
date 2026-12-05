# CI Automation

Ticket bookkeeping, release publishing and the migration guardrails, all driven from GitHub Actions.

Bitrise builds, GitHub automates. Bitrise holds no Linear credential. "A release
shipped" is read from the check run Bitrise's GitHub integration already posts, so
the Linear rules live in one place and a Bitrise config change cannot silently stop
moving tickets.

## Ticket lifecycle

Keys are parsed from branch names, PR titles and commit subjects. Only Linear keys
of the Pera team (`PER-<digits>`) count, and only at a word boundary, so `pera-`
branches, retired Jira `PERA-` keys and words like `super-12` are ignored.

| When                                 | Target state   | Also                     | Workflow                  |
| ------------------------------------ | -------------- | ------------------------ | ------------------------- |
| Ticket branch first pushed           | In Progress    |                          | `linear-sync.yml`         |
| PR opened non-draft, or marked ready | In Code Review |                          | `linear-sync.yml`         |
| PR closed without merging            | In Progress    | only from In Code Review | `linear-sync.yml`         |
| Nightly or rc shipped green          | In QA          | assigned to Eric (QA)    | `linear-release-sync.yml` |
| Store (`vX.Y.Z`) shipped green       | Done           | from In QA or later      | `linear-release-sync.yml` |

A store release also adds the label `Release: vX.Y.Z` to every ticket it names, whatever its state.

Only branch creation moves a ticket to In Progress; pushing review fixes to an
open PR would otherwise drag it back out of In Code Review. Merging moves nothing:
a ticket reaches In QA with the first green nightly or rc that contains it, so QA
is only handed work it can install. The assignee is set only alongside that move,
so a later build carrying the same ticket never undoes QA handing it back. A store
release covers every commit since the previous store release.

Linear's built-in GitHub automations for the team must stay off, or both will move
the same issue.

## Release publishing

Only stable `vX.Y.Z` tags get a GitHub Release. Nightly (`-alpha.N`) and rc
(`-rc.N`) tags exist to fire Bitrise's release builds; they are tagged but never
published under Releases.

| Tag source                               | Who publishes the GitHub Release            |
| ---------------------------------------- | ------------------------------------------- |
| `release-nightly.yml` / `release-rc.yml` | nobody (prerelease, tag only)               |
| `release-stable.yml`                     | itself or `release-publish.yml`, first wins |
| Hand-pushed stable `vX.Y.Z`              | `release-publish.yml` (`push: tags`)        |
| Any older stable, after the fact         | `release-publish.yml` (`workflow_dispatch`) |

The three workflows that cut tags push with the token of a dedicated GitHub App.
The organization's `release-tags` ruleset restricts `v*` tags to its bypass list,
which holds that app rather than GitHub Actions as a whole: exempting Actions would
let any workflow with `contents: write` cut a release tag. The app's key is a secret
of the `release` environment, which must stay limited to `main`, because a workflow
on any branch can read a repository secret.

A tag pushed with an app token triggers `push: tags` workflows, unlike one pushed
with `GITHUB_TOKEN`, so `release-publish.yml` runs for every tag they cut. It skips
prerelease tags and any release that already exists.

The stable-only rule lives in `tools/release/publish-github-release.sh`, not in the
workflow, so every route to it agrees: hand-pushing a prerelease tag or
dispatching one by name skips just as the scheduled path does. Pinned by
`tools/__tests__/publish-github-release.test.sh`.

## Safety rules

What keeps the automation from damaging a live tracker.

| Rule                       | Effect                                                                                 |
| -------------------------- | -------------------------------------------------------------------------------------- |
| Forward-only               | A ticket only ever moves up the pipeline, except an unmerged close back to In Progress |
| Off-pipeline is parked     | Blocked, Triage, Canceled and Duplicate are left alone                                 |
| Team-scoped                | An issue that has moved out of the `PER` team is left alone                            |
| Commit mandatory           | Only tickets named in a commit are moved; ones that ship no code are moved by a person |
| Never fails a build        | Every stage exits 0; problems surface as warning annotations                           |
| Reads retry, writes do not | A timed-out write may already have applied server-side                                 |

Forward-only ranks the team's own states by type (backlog, unstarted, started,
completed), then board position, so the board's column order is the pipeline
order. Blocked is parked by name: Linear types it as started and places it after
In QA, so a rank would read it as past In QA.

`DRY_RUN=1` makes any stage read and report while withholding every write.

## Migration guardrails

What stops a pull request that would lose stored data on upgrade. See
[MIGRATIONS.md](MIGRATIONS.md#adding-a-migration) for what each check enforces.

| Check                                                                                           | Runs on                                        | Job (`ci-pr-checks.yml`) |
| ----------------------------------------------------------------------------------------------- | ---------------------------------------------- | ------------------------ |
| `pera/shipped-migrations-unchanged`, `pera/migration-has-spec`, `pera/store-migration-fixtures` | every PR                                       | Lint, lanekeep step      |
| `node tools/check-migration-lock.mjs --base <PR base>`                                          | every PR                                       | `migration-lock`         |
| `pnpm test:upgrade --faults` on LocalNet: every release set, then one fault per point           | PRs `tools/upgrade-harness/affected.mjs` flags | `upgrade-harness`        |

`upgrade-harness` decides inside the job rather than through a `paths:` filter, the same pattern as
the extension e2e job: a path-filtered workflow that never starts leaves a required check pending,
so it could never be made required. On an unrelated PR it costs a checkout and a `git diff`, and
both scripts are dependency-free, so neither job installs anything before deciding.

No workflow runs the device checks (`pnpm test:upgrade-device`): each run prebuilds and compiles the
native bench variant and boots a simulator or emulator per platform, and iOS needs a macOS runner,
which this repository's workflows do not use. Run them by hand for a change to stored data.

## Scripts

| Script                                    | Owns                                                    |
| ----------------------------------------- | ------------------------------------------------------- |
| `tools/linear-sync.sh`                    | every write to Linear: state moves, assignee and labels |
| `tools/release/tickets.sh`                | which tickets a tag delivered                           |
| `tools/release/previous-release-tag.sh`   | previous tag on the same channel, no fallback           |
| `tools/release/range-start.sh`            | the above plus the prerelease-only fallback             |
| `tools/release/publish-github-release.sh` | idempotent GitHub Release creation                      |
| `tools/release/promote-rc-tag.sh`         | resolving an rc and tagging its commit as stable        |
| `tools/release/cap-changelog.sh`          | keeping the Slack card under the 3000-char block limit  |
| `tools/qa/smoke-verdict.sh`               | the pass/fail verdict for a finished Robot smoke run    |
| `tools/qa/notify-e2e-failure.sh`          | the Slack alert for a failed device E2E run             |

`alpha` and `rc` interleave on `main`, so ranges are always per-channel: an
unrestricted `git describe` would diff a Friday RC against Thursday's nightly.

## Configuration

Repository secret: `LINEAR_API_KEY`, a personal API key of an account that can edit
`PER` issues. Without it every stage degrades to a warning and no writes. The team
key and QA assignee are in-repo values, so the Linear flow needs no other setup. The
assignee is a Linear username (`displayName`), resolved to a user at run time;
zero or several active matches skip the assignment with a warning.

Environment `release`, limited to `main`: variable `RELEASE_APP_CLIENT_ID` and secret
`RELEASE_APP_PRIVATE_KEY`, from the release app. Without them the three workflows
that cut tags fail. Create the environment before anything runs in it, because GitHub
creates a missing one with no branch limit.

## Verifying changes

`tools/__tests__/*.test.sh` cover the sync, range and release-publishing logic,
against a stubbed Linear API or a throwaway git repo. The `CI Lint` job in
`ci-pr-checks.yml` runs those suites; the shared `actionlint` job there runs
`actionlint` and `shellcheck --severity=error`.

Run one locally with `bash tools/__tests__/linear-sync.test.sh`.

See also: [RELEASE.md](RELEASE.md) for store submission.
