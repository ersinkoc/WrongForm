# ADR 1308 — Guide operators through first Compose setup

Status: Accepted

## Context

First-time operators must retrieve the installation key on the server. Showing SMTP inputs alongside essential account details can make mail setup appear required.

## Decision

Place the command for reading the key from Docker Compose in an expandable help section next to the key field. Use a separate, initially closed disclosure for the optional SMTP fields when the setup API reports that configuration is available.

## Consequences

Operators can complete the basic setup with the key, public URL and administrator details. The browser wizard still accepts SMTP configuration when the operator opens that section. The command displays the key only to the operator who runs it on the server.
