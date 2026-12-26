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
- **Plugin SDK:** the `mapProviders` contribution, and new optional properties for field types. [SDK reference](docs/specs/06-plugin-sdk.md)

### Fixed

- Receipt emails to respondents no longer include fields that the form hides from them. Version 1.0.0 can include these values.
- Compose services start again after a crash or a Docker restart.
- The form page no longer requests two of its scripts twice.

### Upgrade notes

- Run the database migrations as usual. Migration `0212` adds one column to respondent sessions.
- Update your copy of the Compose file to get the restart policy and the `WRONGFORM_MAPS` variable.

## 1.0.0 (2026-12-24)

The first stable release. [Release notes](docs/release/1.0.0-notes.md)

## 0.9.0 (2026-12-23)

Pre-release. [Release notes](docs/release/0.9.0-notes.md)
