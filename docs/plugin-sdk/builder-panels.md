# Builder panels

A builder panel adds a tab to the editor tools on the left or to the field settings area on the right. The tabs follow those areas into the compact editor drawers. The editor offers them to members with form edit access.

Build and check the [form overview example](../../plugins/examples/builder-panel) from the workspace root.

```sh
pnpm --filter @wrongform/plugin-example-builder-panel build
pnpm --filter @wrongform/plugin-example-builder-panel check
```

Install it as a platform plugin, enable it for an organization, and open a form draft. **Form overview** shows the active page and its top-level items. **Selection summary** shows the selected fields.

## Register a panel

Declare `builderPanels` in the manifest and register the component in the `builder` entry. Choose an area, a plugin-local name, and a localized tab label.

The component receives `BuilderPanelProps` from `@wrongform/plugin-sdk/client`. Its props include the draft schema as a detached copy, the active page ID, selected node IDs and the editor locale. The editor provides fresh input as the draft and selection change.

See the [SDK specification](../specs/06-plugin-sdk.md) for the plugin manifest and builder entry.
