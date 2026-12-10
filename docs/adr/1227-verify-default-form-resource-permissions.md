# ADR 1227 — Verify default form resource permissions

Status: Accepted

## Context

Dataset maintenance, theme administration and theme selection use distinct authorities. Their individual integration tests cover the domain behavior.

## Decision

Exercise the default roles in two PostgreSQL fixture organizations. Verify dataset revisions, theme metadata and private media grants. Check that a form editor can select an organization theme under form authority while organization theme settings remain restricted.

## Consequences

The release report records default-role evidence for the form resource routes and verifies that the two organizations retain their own files, themes and dataset rows.
