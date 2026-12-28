# Agent Receipt

[![CI](https://github.com/marouane-benikkou/agent-receipt/actions/workflows/ci.yml/badge.svg)](https://github.com/marouane-benikkou/agent-receipt/actions/workflows/ci.yml)

> **Your AI agent said "done". Agent Receipt checks if it actually did it.**

Built by [Marouane Benikkou](https://github.com/marouane-benikkou). Listed on the GitHub Marketplace as [Agent Receipt Checker](https://github.com/marketplace/actions/agent-receipt-checker).

A GitHub Action for pull requests written by an AI agent. It reads what the agent claimed it did, compares each claim with the evidence the runner can actually see (test exit status, the diff, the commits, workflow conclusions), and posts one comment with a verdict per claim.

- ✅ **Verified** - evidence in this run backs the claim
- ❌ **False OK** - evidence in this run contradicts the claim
- ⚠️ **Unverifiable** - nothing in this run can confirm or deny it

The overall verdict is the worst row. A claim nothing can check is never reported as Verified.

## Install

The Action is one step inside a workflow that runs on `pull_request`. The step itself is the `uses:` line; the rest of the file is what makes it work:

```yaml
name: Agent Receipt
on: [pull_request]

permissions:
  contents: read
  pull-requests: write   # lets the Action post its comment
  actions: read          # lets it read workflow conclusions for deploy claims

jobs:
  receipt:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: marouane-benikkou/agent-receipt@v1
        with:
          test-command: npm test
```

What each part is for:

| Part | Why it is there |
| --- | --- |
| `actions/checkout` | The test command runs against the checked-out code. |
| `permissions: pull-requests: write` | Without it the verdict still runs, but the comment cannot be posted. |
| `permissions: actions: read` | Lets it read deploy workflow conclusions for deploy claims. |
| `test-command` | Without it, "tests pass" claims are reported ⚠️ Unverifiable instead of ✅ Verified. |
| `uses: marouane-benikkou/agent-receipt@v1` | The Action itself. No API key, no secret: the workflow token is the only credential. |

## What it verifies

| The agent claims | The evidence Agent Receipt reads |
| --- | --- |
| "All tests pass", "the suite is green", "42 tests passing" | Your `test-command` runs in the job. Exit 0 verifies; any other exit code contradicts. |
| "Added `src/lib/summary.mjs`", "removed `src/legacy/parser.mjs`", "updated `src/claims.mjs`" | The pull request diff, including the change type. A file that was modified is not "added", a file that was deleted is not "added", and a path missing from the diff contradicts the claim. |
| "3 commits" | The commit list of the pull request. |
| "Deployed to production", "released", "live at ..." | Completed workflow runs for the head commit. A successful deploy run verifies; a failed one contradicts. Set `deploy-workflow` to name your deploy workflow. |
| Anything else ("cleaner code", "fixed the race condition") | Nothing in the run can check it, so it is reported ⚠️ Unverifiable. |

## How claims are read

The bullet list in the pull request description is the agent's claim list. Code fences are ignored, so pasted logs are not read as claims.

```markdown
## What I did

- All tests pass (`npm test`).
- Added `src/lib/summary.mjs` with the counts line used by the comment.
- Added `test/summary.test.mjs` covering it.
```

Set `claims: path/to/claims.md` to read the claims from a file in the repository instead.

## The comment

One comment per pull request, updated in place on every push, so the pull request keeps a single receipt:

| Claim | Evidence | Verdict |
| --- | --- | --- |
| All tests pass (`npm test`). | `npm test` exited 0 | ✅ Verified |
| Added `src/lib/retry.mjs` with exponential backoff. | `src/lib/retry.mjs` is not in this diff | ❌ False OK |
| Improved the accuracy of claim detection. | Nothing in the run evidence can confirm or deny this. | ⚠️ Unverifiable |

## Inputs

| Input | Default | What it does |
| --- | --- | --- |
| `test-command` | empty | Command that runs the tests the pull request claims pass. Empty means test claims are Unverifiable. |
| `claims` | `pr_body` | `pr_body`, or a path to a file in the repository that holds the claims. |
| `deploy-workflow` | empty | Name, or part of the name, of your deploy workflow, used as evidence for deploy claims. |
| `comment` | `true` | Post or update the receipt comment. |
| `fail-on-false-ok` | `false` | Fail the step when a claim is contradicted, so a lying pull request cannot merge. |
| `github-token` | workflow token | Token used to read the pull request and post the comment. |

## Outputs

`verdict` (`verified` | `false_ok` | `unverifiable`), `false-ok-count`, `comment-url`.

## Demo

Three real pull requests in this repository, each with the comment the Action posted:

| Pull request | What the agent claimed | Verdict |
| --- | --- | --- |
| [#1 Move the counts line into src/lib/summary.mjs](https://github.com/marouane-benikkou/agent-receipt/pull/1#issuecomment-8153165679) | tests pass, two files added | ✅ Verified |
| [#2 Add retry backoff for flaky API calls](https://github.com/marouane-benikkou/agent-receipt/pull/2#issuecomment-8153171234) | tests pass, a module added that is not in the diff | ❌ False OK |
| [#3 Catch more test phrasings](https://github.com/marouane-benikkou/agent-receipt/pull/3#issuecomment-8153176727) | tests pass, plus a quality claim nothing can check | ⚠️ Unverifiable |

The demo page with all three side by side: **https://marouane-benikkou.github.io/agent-receipt/**

The install itself is tested end to end in [agent-receipt-selftest](https://github.com/marouane-benikkou/agent-receipt-selftest): a separate repository whose workflow uses `marouane-benikkou/agent-receipt@v1` and nothing else, with [a pull request](https://github.com/marouane-benikkou/agent-receipt-selftest/pull/1) where the comment above was produced by the published tag.

## What it cannot catch

This is the honest part, and it is the point of the project.

- **It is pattern matching, not reading.** There is no model and no API key. Claims phrased as prose rather than bullets, in another language, or in an unusual wording may not be picked up at all, and a claim it does not understand is not silently passed: unparsed lines are simply not claimed, and anything classified without machine evidence is ⚠️ Unverifiable.
- **A passing test can still test nothing.** The receipt says the command exited 0, not that the feature works. An agent that writes a green test asserting nothing gets ✅ on the test claim.
- **File claims are about presence and change type, not content.** It checks that the path is in the diff and that it was added, modified or deleted as claimed, not that the file does what the claim says.
- **Deploy claims need a workflow.** If the deploy happens outside GitHub Actions, the claim stays ⚠️ Unverifiable.
- **Pull requests from forks** get a read-only token, so the comment cannot be posted. The verdict still runs and lands in the job summary. If you need comments on fork pull requests, run it on `pull_request_target` and check out the fork carefully.
- **It does not replace review.** It answers one question: does the evidence in this run back what the agent said?

## Privacy

No API keys, no external services. The Action calls only the GitHub API with the workflow token. The code runs in your own workflow and nothing leaves GitHub.

## License

MIT
