# ADR 1358 — Start MobileSafari before the Tahoe driver session

Status: Accepted

## Context

On macOS 26 ARM64, an explicit MobileSafari launch returned a PID, but both Launch Services requests for the local health URL timed out. A later run delegated the app launch to SafariDriver. It reached neither a session nor the health URL. Its diagnostics showed the iPhone home screen and an active web inspector service without MobileSafari. [Explicit launch](https://github.com/ersinkoc/WrongForm/actions/runs/49961528529/job/153997730847) · [Driver startup](https://github.com/ersinkoc/WrongForm/actions/runs/49966353877/artifacts/17076983123)

## Decision

After direct boot and the Simulator window request on macOS 26, explicitly start MobileSafari on the test device with a three-minute deadline. Keep the health URL navigation and verification inside the first SafariDriver session. Retain the macOS 15 launch and health sequence.

## Consequences

The trial isolates the app launch from Launch Services URL navigation. Startup failures stop before the form journey and carry a separate deadline diagnostic. Only the complete native form report can satisfy the browser acceptance criteria.
