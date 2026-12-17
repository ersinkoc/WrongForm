# ADR 1377 — Offline Estonian form locale

Status: Accepted

## Context

Estonian forms need local identity fields, contact formats and reusable privacy blocks. The population register describes the personal code as a date and sex prefix followed by an associated sequence and check digit.

References include the [Population Register](https://www.siseministeerium.ee/en/activities/population-procedures/population-register), the [RIHA checksum description](https://www.riha.ee/api/v1/systems/pria-MATS/files/1492a123-86a8-013b-297e-1c546402bad1#page=46), [postal addressing guidance](https://www.omniva.ee/abi/kuidas-kirja-adreseerida), and [GDPR Articles 7 and 13](https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng/).

## Decision

Validate the 11 ASCII digits, the assigned century markers 1–6, a Gregorian calendar date and the two-weight modulo-11 checksum. Expose date and encoded sex as separate WFX functions. Invalid codes yield null for extraction. Use the existing sensitive-field treatment for identifiers and perform the same checks in the browser and server.

Register the Estonian address format, established +372 number metadata, Estonian labels and separate notice and consent blocks. Include the package in standard installations and default activation for new organizations. Existing organizations can enable it from Plugins.

## Consequences

The field checks code structure offline. Identity verification through Smart-ID or Mobile-ID is an optional separate integration.
