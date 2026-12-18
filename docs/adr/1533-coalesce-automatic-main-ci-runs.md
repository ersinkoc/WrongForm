# ADR 1533 — Coalesce automatic main CI runs

Status: Accepted

## Context

Main receives several pushes while a full CI run is still in progress.
Every queued run can start the full test matrix, delaying newer commits
and the final jobs of older runs.

## Decision

Use one concurrency group for initial automatic main push runs, with
one pending run and no interruption of the running workflow. Each CI
rerun or pull request run uses its own run ID as its group.
[GitHub Actions concurrency](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency)

## Consequences

A newer push can replace an older pending run. A selected release
candidate still needs its own successful CI. A cancelled run is visible
in the candidate report and can be rerun at its original commit.
[GitHub Actions reruns](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs)
