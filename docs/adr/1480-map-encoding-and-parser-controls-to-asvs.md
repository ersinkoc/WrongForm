# ADR 1480 — Map encoding and parser controls to ASVS

Status: Accepted

## Context

The ASVS release checklist has unassessed encoding and sanitization requirements. WrongForm has tests for several of their application boundaries.

## Decision

Map only the exercised output contexts, URL policies, template formats, SMTP boundary and XML readers. Record non-applicability for LDAP, LaTeX, JNDI and Memcached in the bundled distribution. Cover rejection of a document type declaration in the DOCX main part with an explicit regression test.

## Consequences

The checklist distinguishes mapped controls from requirements still under assessment. The evidence applies to the listed application and deployment surfaces.
