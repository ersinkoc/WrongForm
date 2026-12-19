# ADR 1614 — Protect unsaved script navigation

Status: Accepted

## Context

The script editor warns about unpublished local text when its document
unloads. In-app route changes apply browser history in the same document,
so those changes can unmount the editor without triggering the warning.

## Decision

Open and leave individual script drafts through document navigation.
Switching between drafts also opens a document. The existing unsaved
change handler can then protect both management links and browser history
navigation. Keep history-only changes for an unchanged draft identity.

## Consequences

Cancelling the browser confirmation keeps the current source and draft
page. A saved draft can be left without a warning. The editor still
creates a stored source version only through the explicit save action.
[Browser confirmation behavior](https://developer.mozilla.org/en-US/docs/Web/API/Window/beforeunload_event)
