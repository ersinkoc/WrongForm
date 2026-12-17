# Administration pages

Declare `adminPages` in the manifest and provide both server and builder entries. In the server entry, register a local ID, path, localized title and a tenant-level permission. The builder entry registers a React component with the same ID. It receives the admin locale through `AdminPageProps`.

Use `/<name>` for a primary destination or `/settings/<name>` for a settings destination. The host prefixes both paths with `/admin/extensions/<pluginId>`. Add a localized `nav.label` for a navigation link. Omit `nav` for a direct-link destination. Optional `nav.order` orders extension links within their group.

WrongForm exposes the page to active organization members with the stated permission while the plugin is enabled. Plugin API endpoints must authorize their own requests. The page component runs in the administration document under the same trust rules as other installed builder bundles.

The [form checklist example](../../plugins/examples/admin-page) registers a bilingual organization settings page.
