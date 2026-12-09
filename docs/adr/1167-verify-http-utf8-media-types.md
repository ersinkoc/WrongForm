# ADR 1167 — Verify browser and SAML UTF-8 media types

Status: Accepted

## Context

The built-in admin and respondent applications serve UTF-8 HTML, JavaScript and CSS. The SAML service provider metadata route builds XML from a string and supplies the registered type without a charset.

## Decision

Attach `charset=utf-8` to the [SAML metadata media type](https://www.iana.org/assignments/media-types/application/samlmetadata%2Bxml). Verify that the packaged HTML documents and their actual JavaScript and CSS assets declare UTF-8 and decode without errors. Verify SAML metadata over the application listener.

## Consequences

Clients can decode metadata using its HTTP header. CI covers the encoding contract for the shipped browser documents and styles.
