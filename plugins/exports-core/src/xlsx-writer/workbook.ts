import type { ExportWriteInput } from '@wrongform/plugin-sdk'
import type { ZipEntry } from '../zip-writer.js'
import { SharedStrings, worksheet } from './sheet.js'
import { relationshipNamespace, spreadsheetNamespace, xml, xmlPart } from './xml.js'

const packageRelationship = 'http://schemas.openxmlformats.org/package/2006/relationships'
const contentTypePrefix = 'application/vnd.openxmlformats-officedocument.spreadsheetml.'

const styles = `<styleSheet xmlns="${spreadsheetNamespace}">
  <numFmts count="2"><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/><numFmt numFmtId="165" formatCode="yyyy-mm-dd hh:mm:ss"/></numFmts>
  <fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>
  <fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
  <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="3">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
    <xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
  </cellXfs>
  <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`

function mainSheetName(locale: string | undefined): string {
  return locale?.split('-')[0]?.toLowerCase() === 'tr' ? 'Yanıtlar' : 'Responses'
}

function fitName(name: string, length: number): string {
  return name.slice(0, length).replace(/[\ud800-\udbff]$/u, '').replace(/[ ']+$/u, '')
}

function registerName(value: string, names: Set<string>): string {
  const clean = Array.from(value.normalize('NFC')).map(character =>
    (character.codePointAt(0) ?? 0) < 32 || ':\\/?*[]'.includes(character) ? '_' : character,
  ).join('').trim().replace(/^'+/u, '')
  const stem = fitName(clean, 31) || 'Sheet'
  let name = stem
  let index = 1
  while (names.has(name.toUpperCase())) {
    const suffix = ` (${++index})`
    name = fitName(stem, 31 - suffix.length) + suffix
  }
  names.add(name.toUpperCase())
  return name
}

function relationship(id: string, type: string, target: string): string {
  return `<Relationship Id="${id}" Type="${relationshipNamespace}/${type}" Target="${target}"/>`
}

function relationships(parts: readonly string[]): string {
  return `<Relationships xmlns="${packageRelationship}">${parts.join('')}</Relationships>`
}

function declareContent(part: string, type: string): string {
  return `<Override PartName="/xl/${part}" ContentType="${contentTypePrefix}${type}+xml"/>`
}

function sheetPath(index: number): string { return `worksheets/sheet${index + 1}.xml` }

export async function* workbookParts(input: ExportWriteInput): AsyncGenerator<ZipEntry> {
  const strings = new SharedStrings()
  const names = new Set<string>()
  const sheets = [registerName(mainSheetName(input.locale), names)]
  yield xmlPart(`xl/${sheetPath(0)}`, worksheet(input, input.locale, strings))
  if (input.tables) {
    for await (const table of input.tables) {
      const index = sheets.length
      sheets.push(registerName(table.name, names))
      yield xmlPart(`xl/${sheetPath(index)}`, worksheet(table, input.locale, strings))
    }
  }
  yield xmlPart('xl/sharedStrings.xml', strings.xml())
  yield xmlPart('xl/styles.xml', styles)
  yield xmlPart('xl/workbook.xml', `<workbook xmlns="${spreadsheetNamespace}" xmlns:r="${relationshipNamespace}"><sheets>${
    sheets.map((name, index) => `<sheet name="${xml(name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join('')
  }</sheets></workbook>`)
  yield xmlPart('xl/_rels/workbook.xml.rels', relationships([
    ...sheets.map((_, index) => relationship(`rId${index + 1}`, 'worksheet', sheetPath(index))),
    relationship('styles', 'styles', 'styles.xml'),
    relationship('strings', 'sharedStrings', 'sharedStrings.xml'),
  ]))
  yield xmlPart('_rels/.rels', relationships([relationship('rId1', 'officeDocument', 'xl/workbook.xml')]))
  yield xmlPart('[Content_Types].xml', `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
    <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
    <Default Extension="xml" ContentType="application/xml"/>
    ${declareContent('workbook.xml', 'sheet.main')}
    ${declareContent('styles.xml', 'styles')}
    ${declareContent('sharedStrings.xml', 'sharedStrings')}
    ${sheets.map((_, index) => declareContent(sheetPath(index), 'worksheet')).join('')}
  </Types>`)
}
