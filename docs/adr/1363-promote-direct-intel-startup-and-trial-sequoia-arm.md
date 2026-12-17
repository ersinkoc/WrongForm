# ADR 1363 — Promote direct Intel startup and trial it on Sequoia ARM64

Status: Accepted

## Context

The [direct Intel trial](https://github.com/ersinkoc/WrongForm/actions/runs/49995647055/job/154109533957) completed the native iOS 16.0 form and stored its response. The [window-started run on the same commit](https://github.com/ersinkoc/WrongForm/actions/runs/49995637507/job/154109497318) also passed after a longer startup. An earlier [window-started run](https://github.com/ersinkoc/WrongForm/actions/runs/49991756251/job/154096841381) could neither confirm startup nor remove its stalled simulator. Earlier macOS 15 ARM64 trials used window startup and failed to establish a SafariDriver session.

## Decision

Use the validated direct startup for Intel pushes and default manual Intel runs. Keep window startup available by explicitly disabling direct Intel startup. Offer a manual macOS 15 ARM64 run with the same direct startup, bundled Xcode 16.4 and macOS 15 Safari preparation.

## Consequences

The default Intel job uses the verified path that starts the test simulator before opening its window. The optional ARM64 job compares the same startup sequence on the older hosted toolchain. The simulator version, browser interaction and stored-response requirements remain in effect.
