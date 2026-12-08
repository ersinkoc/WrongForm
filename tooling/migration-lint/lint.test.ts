import { expect, test } from 'vitest'
import { lintMigration } from './lint.ts'

test('reports incompatible changes in multi-action ALTER TABLE statements with source lines', () => {
  expect(lintMigration(`ALTER TABLE IF EXISTS ONLY core."Form Results"
    ADD COLUMN enabled boolean NOT NULL DEFAULT true,
    DROP COLUMN IF EXISTS obsolete,
    ALTER COLUMN code SET DATA TYPE varchar(20),
    ADD COLUMN note text NOT NULL;
ALTER TABLE core."Form Results" RENAME COLUMN "Old Label" TO label;`)).toEqual([
    { line: 3, kind: 'drop-column' },
    { line: 4, kind: 'change-column-type' },
    { line: 5, kind: 'add-required-column' },
    { line: 6, kind: 'rename-column' },
  ])
})

test('ignores comments, data, constraints, and safe additive schema changes', () => {
  expect(lintMigration(`-- ALTER TABLE core.forms DROP secret;
/* ALTER TABLE core.forms RENAME secret TO old;
   /* nested comment */ ALTER TABLE core.forms DROP published; */
CREATE TABLE core.fixture (id text NOT NULL);
ALTER TABLE core.forms ADD CONSTRAINT available CHECK (text IS NOT NULL),
  ADD optional text, DROP CONSTRAINT old_check;
ALTER TABLE core.forms ADD COLUMN title text DEFAULT 'comma, NOT NULL;\'\'quoted' NOT NULL;
INSERT INTO core.forms (title) VALUES ('ALTER TABLE core.forms DROP id;');
SELECT $embedded$ALTER TABLE core.forms DROP id;$embedded$;
ALTER TABLE core.forms RENAME TO forms_archived;
ALTER TABLE core.forms RENAME CONSTRAINT available TO current_check;`)).toEqual([])
})

test('accepts a leading contract marker and ignores markers within a statement', () => {
  expect(lintMigration('\n -- wrongform:migration contract\nALTER TABLE core.forms DROP title;')).toEqual([])
  expect(lintMigration("SELECT '-- wrongform:migration contract';\nALTER TABLE core.forms DROP title;")).toEqual([
    { line: 2, kind: 'drop-column' },
  ])
})

test('reports direct DDL in an anonymous block and gives its original line', () => {
  expect(lintMigration(`DO $migration$
BEGIN
  ALTER TABLE core.forms DROP notes;
END
$migration$;
ALTER TABLE core.forms ADD title text NOT NULL DEFAULT NULL;`)).toEqual([
    { line: 3, kind: 'drop-column' },
    { line: 6, kind: 'add-required-column' },
  ])
})
