# ADR 1262 — Stabilize workbook compatibility runner packages

Status: Accepted

## Context

GitHub run 48538690071 failed before workbook tests. Its Ubuntu 26.04
runner refreshed only the Microsoft feed and could not find
`libreoffice-calc`.

## Decision

Pin the workbook job to the project's Ubuntu 24.04 test runner version.
Use its Ubuntu package source explicitly, retry transient downloads, and
fail on an incomplete index refresh before installing Calc.

## Consequences

The workbook tests still run against real LibreOffice Calc.
