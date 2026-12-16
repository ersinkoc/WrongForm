# ADR 1337 — Reopen MobileSafari before the final attach attempt

Status: Accepted

## Context

[An Intel iOS run](https://github.com/ersinkoc/WrongForm/actions/runs/49888263271/job/153741968153) opened the loopback health page. Both session requests timed out waiting for `RWIApplication` and reported that no session was created. A fresh workflow attempt repeats the entire installation and simulator setup.

## Decision

Keep the first immediate retry. If both iPhone session requests return the known `session not created` attachment error, relaunch MobileSafari on the same disposable simulator, open the same loopback health page, and make one final session request. If relaunch fails, report the attachment failure. Other session errors and unanswered requests retain their original outcome.

## Consequences

Recovery runs before the participant journey and requires two explicit no-session responses. The complete iOS form and persisted response still determine acceptance.
