import { expect, test } from 'vitest'
import { releaseManifest } from './pack.ts'

const source = {
  name: '@wrongform/plugin-sdk', version: '0.0.0', private: true, type: 'module',
  exports: { '.': { types: './dist/index.d.ts', import: './dist/index.js' } },
  dependencies: { '@wrongform/schema': 'workspace:*', '@oxog/vld': '3.3.3' },
  scripts: { build: 'tsup', postinstall: 'unexpected' },
}

test('prepares standalone release metadata without altering the workspace manifest', () => {
  const manifest = releaseManifest(source, 'plugin-sdk', '1.0.0')
  expect(manifest).toMatchObject({
    name: source.name, version: '1.0.0', license: 'MIT', files: ['dist'],
    publishConfig: { access: 'public' }, exports: source.exports,
    dependencies: { '@wrongform/schema': '1.0.0', '@oxog/vld': '3.3.3' },
  })
  expect(manifest).not.toHaveProperty('private')
  expect(manifest).not.toHaveProperty('scripts')
  expect(source).toMatchObject({ private: true, version: '0.0.0', dependencies: { '@wrongform/schema': 'workspace:*' } })
})

test('rejects unstable releases, undeclared workspace dependencies and local packages', () => {
  expect(() => releaseManifest(source, 'plugin-sdk', '01.0.0')).toThrow('Expected a stable version')
  expect(() => releaseManifest(source, 'engine', '1.0.0')).toThrow('Expected @wrongform/engine')
  expect(() => releaseManifest({ ...source, dependencies: { '@wrongform/kernel': 'workspace:*' } }, 'plugin-sdk', '1.0.0'))
    .toThrow('outside the SDK release set')
  expect(() => releaseManifest({ ...source, dependencies: { '@oxog/vld': 'file:../vld.tgz' } }, 'plugin-sdk', '1.0.0'))
    .toThrow('must use a registry version')
})
