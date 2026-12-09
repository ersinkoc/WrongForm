# ADR 1100 — Save builder conversations on the assigned database

Status: Accepted

## Context

Saved conversations belong to a form and its requesting user. On an assigned database the form is local and the user account is on the primary.

## Decision

Read the conversation from the current content placement after checking primary workspace access. For assigned writes, the platform path verifies current membership and target ownership and uses one scoped recipient reference. The target accepts new conversation rows through that platform path. Check draft placement and conversation revision again before appending the model reply.

## Consequences

The application role keeps its existing recipient protections. A reference grants no account access. The saved conversation follows the form and stays private to its owner.
