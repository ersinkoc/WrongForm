# Changelog

This file lists the changes that matter to people who run, use or extend WrongForm. Changes stay under **Unreleased** until the next version is published. They are not part of the published images.

## Unreleased

### Added

- **Location field.** Respondents pick a point on a map, search for a place, use their current location or type coordinates. The map needs an OpenStreetMap-compatible service that you configure. [Map setup](docs/operations/self-hosting.md#maps)
- **Time limits.** A form or a page can have a time limit, with a choice of what happens when the form's time runs out. You can also record the time spent on each question.
- **Scoring.** The score field adds up the points of answers and shows a result and feedback.
- **Random order.** Pages, questions, options and matrix rows can appear in random order.
- **More question types.** Several text or number inputs in one question, choices with a comment, text, number and dual-scale matrices, and language, browser and gender questions.
- **Choice looks.** Choices can be shown as buttons, pictures or a dropdown.
- **Matrix conditions.** Matrix rows and columns can appear by condition.
- **First password.** Members who joined through an email link can create a password.
- **Installation from one container**, with a NineDeploy guide.
- **Backup and restore** for Compose installations.
- **PDF renderer on Ubuntu and similar hosts.** An optional Compose file lets Chromium start where Docker blocks its sandbox. [PDF setup](docs/operations/self-hosting.md#set-up-the-pdf-renderer)
- **Plugin SDK:** the `mapProviders` contribution, new optional properties for field types, and localized names for plugin settings. [SDK reference](docs/specs/06-plugin-sdk.md)

### Changed

- **Management pages.** Lighter lines, smaller text on desktop, clearer status labels, and dark colors that match.
- The menu groups organization settings by purpose. The language setting and sign-out are in the account menu at the top right.
- Tabs connect a form's details, responses, analytics and workflows.
- Organization settings are split into General, Sign-in, Security and Response data tabs.
- The response panel keeps its sections on one row, and the form editor needs less space for its toolbar and field list.
- On phones, lists such as members, roles and plugins show each row as a compact card with its status and actions in view.
- The overview and analytics show their numbers side by side on phones. The authenticator has its own card on the account security page, and settings offer to reload only after someone else changed them.
- Approval tasks are shorter, response filters stay on one line where they fit, and the workflow editor has a wider canvas with readable result names. Decimal answers follow the panel language in response lists.
- Response lists show the first three text, number or date answers until you choose columns or a saved view. The email column appears only when a listed response has an email address.
- Response lists, dashboard views and scheduled dashboard PDFs show the names of chosen options instead of their stored values. Filters offer the options of a choice field as a list. API callers can request the names with `includeOptions=true`.
- The workflows page opens the first active workflow.
- Dashboards show counters side by side on phones and say why a component could not be added.
- Settings dialogs no longer stretch across the whole page, and their close button is at the top right.
- Permissions for roles, API keys and workspace access are grouped and described in plain words.
- The member list shows names. System roles appear in the language of the panel.
- Every page of a form, including the PDF designer, shows the same path back to the form and the form list.
- Plugin lists have a search box, and the organization's list can be filtered by status. The queue list starts with queues that have open work.
- The organization's language and time zone are chosen from searchable lists, and its colors with a color picker.
- The panel shows plans by name. Plugin details list settings by name instead of raw JSON, with names and help in English and Turkish, and the platform menu uses shorter names.
- Plugin settings are edited directly: an empty setting uses its default. The platform's plugin list shows names instead of IDs.
- The PDF designer starts new templates from one menu: blank, with AI or from an existing PDF. When the PDF renderer is missing, the preview says so.
- The audit history describes events in plain words and shows names of people, forms, roles and workspaces that you can open. On phones it starts with its filters closed.
- The overview shows plan usage and recently edited forms. The roles page summarizes the permissions of each role.

### Fixed

- **Security:** the live update connection uses `ws` 8.23.4, which fixes four ways to overload or crash the server. Version 1.0.0 contains the affected package.
- The audit history lists entries from newest to oldest. With ten or more entries, the order was wrong and later pages could leave entries out.
- Receipt emails to respondents no longer include fields that the form hides from them. Version 1.0.0 can include these values.
- Compose services start again after a crash or a Docker restart.
- The form page no longer requests two of its scripts twice.
- Workflow tasks set to do nothing at their deadline stay open. A failed reminder or escalation no longer fails the step.
- Only the respondent can complete a request for changes. Members can no longer decide or reassign it.
- A directory (SCIM) can no longer activate a member whose invitation is pending. A removed owner or administrator returns as a viewer.
- Changes to an enabled OIDC or SAML provider check its role mapping again.
- Previews of encrypted files and files that are not images are refused before a link is created.
- Editing a matrix keeps the answers in hidden rows and columns.
- Submissions with a value of the wrong type in an optional field are rejected.
- Very deeply nested answers no longer stall the server.
- A legal hold created while a response is being erased no longer slips past the check.
- Refunds and payment notifications keep working after an update of the built-in payment provider.
- A failed privacy request of a suspended organization is marked as failed instead of staying in progress.
- Installations with several Netgsm accounts no longer request a new SMS token each time the account changes.
- Stopping the server no longer waits for an unresponsive mail or SMS provider.
- The editor's AI chat says when the organization requires a local model or blocks sensitive data.
- A PDF that could not be recorded no longer stays in file storage.

### Upgrade notes

- Run the database migrations as usual. Migration `0212` adds one column to respondent sessions.
- Update your copy of the Compose file to get the restart policy and the `WRONGFORM_MAPS` variable.
- Back up before you update. Version 1.0.0 rejects responses to forms that were published with this version, even though `/readyz` reports ready. To go back, [restore the backup](docs/operations/self-hosting.md#update-a-compose-installation).

## 1.0.0 (2026-12-24)

The first stable release. [Release notes](docs/release/1.0.0-notes.md)

## 0.9.0 (2026-12-23)

Pre-release. [Release notes](docs/release/0.9.0-notes.md)
