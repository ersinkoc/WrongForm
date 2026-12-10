# Generate TypeScript types from OpenAPI

From the WrongForm repository, download the OpenAPI document from your installation and generate its TypeScript declarations. The example uses the default Compose port.

```sh
curl -fsS http://127.0.0.1:3000/api/v1/openapi.json -o wrongform.openapi.json
pnpm sdk:types wrongform.openapi.json wrongform-api.d.ts
```

The generator produces the same declarations for the same document. Use `OpenApiOperations` to look up an operation by ID, `OpenApiPaths` to look it up by HTTP method and path, and `OpenApiComponents` to find a reusable schema. Response types are indexed by status code and media type.

```ts
import type { OpenApiOperations, OpenApiPaths } from './wrongform-api.js'

type Forms = OpenApiPaths['/api/v1/forms']['get']
type Responses = OpenApiOperations['listFormSubmissions']
type Update = OpenApiOperations['updateSubmissionsInBulk']

const forms: Forms['parameters']['query'] = { status: 'published', limit: '20' }
const pending: Responses['parameters']['query'] = {
  filter: JSON.stringify({ field: 'status', op: 'eq', value: 'new' }),
  limit: '20',
}
const review: Update['requestBody']['content']['application/json'] = {
  formId: 'frm_<form-id>',
  ids: ['sub_<response-id>'],
  action: 'setStatus',
  params: { status: 'in_review' },
}
type FormPage = Forms['responses'][200]['content']['application/json']
type UpdateError = Update['responses']['default']['content']['application/problem+json']
```

Query parameters use their HTTP string representation. The SDK converts application-level filters and page sizes for you. [SDK examples](./sdk.md)

The generator supports object properties, unions, tuples, and local schema references. WrongForm validates constraints such as lengths and patterns when it receives a request. After upgrading your installation, download its updated API document, regenerate the declarations, and type-check your client.

## Authentication gates

The OpenAPI document includes the `x-wrongform-authentication` field on each operation.

| Value | Shared HTTP adapter behavior |
| --- | --- |
| `required` | Requires a management identity. |
| `platform` | Requires a platform administrator session with verified MFA. |
| `optional` | Looks up a management identity and accepts an anonymous request. |
| `none` | Leaves identity checks, where applicable, to the operation. |

Use the operation's requirements to determine which credentials, organization and resource permissions apply. For example, respondent and SCIM operations verify their own credentials. [SDK authentication example](./sdk.md)
