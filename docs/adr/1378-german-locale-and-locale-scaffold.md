# ADR 1378 — German form locale and locale scaffold

Status: Accepted

## Context

German forms need offline tax identifiers and postal validation. The existing `country` scaffold provides a server-side address example. Authors need a scaffold that also demonstrates a field in the builder and respondent runtime.

## Decision

Treat Steuer-ID as sensitive text. Require eleven digits with a nonzero first digit and apply the official check digit algorithm. Normalize lowercase VAT prefixes and check the published `DE` plus nine digits format. Treat five-digit postal codes as text to preserve leading zeroes. Register the German address, existing +49 metadata, German messages, and independent DSGVO notice and consent blocks.

Add a `locale` scaffold alongside `country`. Include a sample field, message dictionaries, address and phone contribution slots, and a consent block. Leave country metadata unset until the author supplies values.

## Consequences

The checks run offline and establish plausibility or format. New organizations enable the bundled German package by default. Existing organizations can enable it from Plugins.

References include [XInneres §2.8.2](https://www.xrepository.de/api/xrepository/urn%3Axoev-de%3Akosit%3Astandard%3Axinneres.basismodul_25.11%3Adokument%3A2025-01-31_Vergleich_XInneres-Basismodul_v25.11_zu_v11#page=44), [the BZSt VAT format table](https://www.bzst.de/SharedDocs/Downloads/DE/Merkblaetter/ust_idnr_aufbau.pdf?__blob=publicationFile&v=2#page=1), [the UPU German postcode format](https://www.upu.int/UPU/media/upu/PostalEntitiesFiles/addressingUnit/deuEn.pdf), and [DSGVO Articles 7 and 13](https://eur-lex.europa.eu/legal-content/EN-DE/TXT/?uri=CELEX%3A32016R0679).
