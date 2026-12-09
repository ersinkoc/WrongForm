# ADR 1172 — Scope CI PDF package installation

Status: Accepted

## Context

A Builder editor job failed before testing because APT could not reach a third-party repository preconfigured on its GitHub runner. The editor uses fixtures for the renderer output. The general PostgreSQL jobs exercise PDF rendering and use system fonts and Poppler tools.

## Decision

Install the existing PDF test packages in the general PostgreSQL shards using the runner's signed Ubuntu archive configuration. Use the same APT source options for the index refresh and package installation.

## Consequences

All six integration jobs remain required. Editor jobs avoid the extra package install. The general shards still run the PDF integration checks with their system dependencies.
