# Inbox actions

An inbox action adds a command to the response detail or bulk selection menu. Register it in the server entry and declare `inboxActions` in the plugin manifest.

The [review batch example](../../plugins/examples/inbox-action) lets a reviewer compare the selected response count with a limit. Build and verify it from the workspace root.

```sh
pnpm --filter @wrongform/plugin-example-inbox-action build
pnpm --filter @wrongform/plugin-example-inbox-action check
```

Install the built plugin as a platform plugin and enable **Review batch example** for an organization. In a form inbox, select responses, open **Plugin actions**, and choose **Check review batch**. Enter a limit between 1 and 200. The action returns the selected count and whether it fits the limit.

## Registration and execution

- Use `scope` to choose `single`, `bulk`, or `both`. Use `permission` to declare the workspace permission required to run the action.
- Declare parameters with a VLD schema. The inbox renders supported scalar fields from its JSON Schema. Other schemas use the JSON input.
- The server checks the organization, current plugin installation, permission, and whether the selected responses belong to the form. The handler receives those IDs and validated parameters.
- Return a localized `message` to display the result in the inbox. The example computes its result from the selection count and requires only the inbox action registry.

See the [SDK specification](../specs/06-plugin-sdk.md) and [inbox API](../specs/07-api.md#46-submissionlar-faz-3).
