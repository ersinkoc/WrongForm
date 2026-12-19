# ADR 1647 — Keep workflow edits while writes finish

Status: Accepted

## Context

Step and graph editing stay available while a workflow save or publication is in flight. Replacing the whole editor draft with the response discards changes made after the request started.

## Decision

Record the draft associated with each save or publication request. Use the returned draft when the editor still has that snapshot. Keep newer local changes otherwise. Always update the confirmed workflow and ETag, and show when edits remain unsaved.

## Consequences

The next save includes the newer draft with the confirmed ETag. The published version continues to represent the saved snapshot selected by the request.
