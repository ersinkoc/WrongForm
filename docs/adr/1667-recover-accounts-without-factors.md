# ADR 1667 — Recover accounts that lost every factor

Status: Accepted by the project owner

## Context

ADR 1185 leaves recovery closed when a user has lost the authenticator, the recovery codes and every accepted passkey. ASVS 6.4.4 requires identity proofing at the same level as enrollment. Accounts are enrolled by an administrator who knows the person, through an invitation sent to their email address.

## Decision

A platform administrator with a verified second factor and a sign-in or factor check from the last ten minutes confirms the person's identity outside WrongForm. They choose how: in person, by video call or by calling a known phone number. Fixed choices keep personal details out of the permanent audit record.

The operation removes the authenticator, recovery codes and passkeys, ends the account's sessions, and writes a platform audit entry and an `account.factors_reset` event in one transaction. It returns no credential. The event sends the account holder an email when installation email is available; otherwise the administrator is asked to tell them.

The web operation refuses platform administrators. An operator with database access uses `wrongform reset-account-factors`, which has the same trust as creating the first administrator.

## Consequences

The person signs in with the existing password or email link and enrolls again. Until then a member account is protected by one factor. Accounts that policy requires to use a second factor must enroll before they reach management data. Organization owners cannot reset factors, because an account can belong to several organizations.
