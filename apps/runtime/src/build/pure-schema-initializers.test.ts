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

test('follows schemas that build on another schema of the same module', () => {
  const source = `import { v } from '@oxog/vld';
    var name = v.string().trim().min(1);
    var summary = v.strictObject({ name });
    var detail = summary.omit({ name: true }).extend({ label: name.exactOptional() });
    var parsed = summary.parse(input);
    var other = external.extend({ name });`
  expect(annotateSchemaInitializers(source, modulePath)).toBe(`import { v } from '@oxog/vld';
    var name = /* @__PURE__ */ v.string().trim().min(1);
    var summary = /* @__PURE__ */ v.strictObject({ name });
    var detail = /* @__PURE__ */ summary.omit({ name: true }).extend({ label: /* @__PURE__ */ name.exactOptional() });
    var parsed = summary.parse(input);
    var other = external.extend({ name });`)
})

test('marks schemas that pipe into another schema', () => {
  const source = `import { v } from '@oxog/vld';
    var email = v.string().trim().toLowerCase().pipe(v.email().max(254));
    var custom = v.string().transform(register);`
  expect(annotateSchemaInitializers(source, modulePath)).toBe(`import { v } from '@oxog/vld';
    var email = /* @__PURE__ */ v.string().trim().toLowerCase().pipe(/* @__PURE__ */ v.email().max(254));
    var custom = v.string().transform(register);`)
})
