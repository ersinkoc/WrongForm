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

test('marks JSON and ISO date schemas through the imported VLD object', () => {
  const source = `import { v as schema } from '@oxog/vld';
    export const initialized = schema.object({
      date: schema.iso.date(),
      time: schema.iso.datetime(loadSettings()).nullable(),
      data: schema.json(),
    });
    const dynamic = schema.iso[method]();
    const unknownFactory = schema.iso.unknown();
    const otherDate = other.iso.date();
    const registered = schema.iso.datetime().meta({ id: 'public' });`
  expect(annotateSchemaInitializers(source, modulePath)).toBe(`import { v as schema } from '@oxog/vld';
    export const initialized = /* @__PURE__ */ schema.object({
      date: /* @__PURE__ */ schema.iso.date(),
      time: /* @__PURE__ */ schema.iso.datetime(loadSettings()).nullable(),
      data: /* @__PURE__ */ schema.json(),
    });
    const dynamic = schema.iso[method]();
    const unknownFactory = schema.iso.unknown();
    const otherDate = other.iso.date();
    const registered = schema.iso.datetime().meta({ id: 'public' });`)
})
