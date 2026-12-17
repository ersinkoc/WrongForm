# ADR 1431 — Mount tenant administration pages

Status: Accepted

## Context

The SDK defines administration pages in its server and builder registries. The administration shell cannot discover or render them.

## Decision

List active page records only for the current member's tenant permissions and require a verified builder entry. Reserve a path under `/admin/extensions/<pluginId>` for each declared relative route. The optional navigation label places the page either in primary navigation or in organization settings, according to the route.

Load the matching builder registration when a member opens the route. Supply the admin locale. Contain module and render errors within the page area. Plugin HTTP routes retain their own authorization requirements.

## Consequences

The example uses a tenant permission and demonstrates a bilingual settings page. The platform and runtime shells retain their current routes.
