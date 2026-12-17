# Dashboard widgets

Declare `dashboardWidgets` in the manifest and provide server and builder entries. In the server entry, register a local name, translated label, icon, default grid size, vld configuration schema and query function. WrongForm persists the configuration on the dashboard and validates it on the server.

Use the same local name in the builder entry. The optional inspector receives `config`, `locale`, `disabled` and `onChange`. Its initial configuration is an empty object. The display component receives the saved `config`, the result `data` and the current `locale`. React rendering and module registration run under the existing builder bundle trust rules.

For custom content, return `DashboardWidgetReport<Data>`. The result has kind `extension`, a title of up to 160 characters, a summary of up to 1,000 characters and JSON data. The whole response can use up to 32 KiB. WrongForm displays the title and uses the summary for printable reports or when the component cannot render. The summary is plain text.

Queries run under the current viewer's tenant and source permissions. Use the widget context's form and workflow metrics methods for analytics data. Scheduled PDF queries run with the recipient's current access.

The [team note example](../../plugins/examples/dashboard-widget) shows a widget with a configuration inspector and a dedicated display component.
