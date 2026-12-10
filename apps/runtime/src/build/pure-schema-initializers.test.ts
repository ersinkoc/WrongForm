import { fileURLToPath } from 'node:url'
import { normalizePath } from 'vite'
import { expect, test } from 'vitest'
import { annotateSchemaInitializers } from './pure-schema-initializers.js'

const modulePath = normalizePath(fileURLToPath(new URL('../../../../packages/sdk-js/dist/index.js', import.meta.url)))

test('marks only construction of VLD schemas in top-level bindings', () => {
  const source = `import { v as schema } from '@oxog/vld';
    export const initialized = schema.object({ name: schema.string().min(1) });
    const deferred = (schema) => schema.string();
    const custom = schema.custom(report);
    const registered = schema.string().meta({ id: 'public' });
    observe(schema.string());`
  expect(annotateSchemaInitializers(source, modulePath)).toBe(`import { v as schema } from '@oxog/vld';
    export const initialized = /* @__PURE__ */ schema.object({ name: /* @__PURE__ */ schema.string().min(1) });
    const deferred = (schema) => schema.string();
    const custom = schema.custom(report);
    const registered = schema.string().meta({ id: 'public' });
    observe(schema.string());`)
})

test('leaves other modules and other packages with matching method names alone', () => {
  const source = "import { v } from '@oxog/vld'; export const data = v.string();"
  expect(annotateSchemaInitializers(source, '/external/packages/sdk-js/dist/index.js')).toBeUndefined()
  expect(annotateSchemaInitializers(source.replace('@oxog/vld', 'another-library'), modulePath)).toBeUndefined()
})
