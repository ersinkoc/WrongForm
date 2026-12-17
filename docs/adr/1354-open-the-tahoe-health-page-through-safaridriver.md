# ADR 1354 — Open the Tahoe health page through SafariDriver

Status: Accepted

## Context

The [macOS 26 ARM64 run](https://github.com/ersinkoc/WrongForm/actions/runs/49961528529/job/153997730847) completed iOS 16.0 boot and installed the fixture certificate. Both attempts to open the loopback health page through `simctl openurl` returned code 60 before SafariDriver started. Apple supports starting simulator Safari by requesting a native WebDriver session. [WebKit documentation](https://webkit.org/blog/9395/webdriver-is-coming-to-safari-in-ios-13/)

## Decision

On macOS 26, allow the first SafariDriver session request to start Safari. After it attaches, navigate the native browser to the verified loopback health endpoint and require the expected address and `status: ok` before the HTTPS flow. Retain the simulator certificate setup, runtime and form acceptance criteria.

## Consequences

The first Safari session can start without Launch Services opening a URL. An incorrect health address or response stops the form proof.
