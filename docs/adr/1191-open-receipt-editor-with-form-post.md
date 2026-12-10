# ADR 1191 — Open the receipt editor with a form POST

Status: Accepted

## Context

The submission receipt included the editing credential in the link path. The correction editor already accepts the same kind of publication-scoped proof in a same-origin form POST.

## Decision

Submit the receipt credential in the body of a native form POST to `/e/editor` when the respondent selects the edit action. Reuse the current publication, tenant scope, edit window and conditional script checks. Keep previously issued document and API paths working for existing clients.

## Consequences

The action opens the editor with one click on the installation and verified organization domains. The receipt offers a button, and the address of the open editor is no longer a reusable edit link. Refreshing the editor may trigger the browser's form resubmission prompt.
