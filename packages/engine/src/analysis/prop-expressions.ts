type Props = Readonly<Record<string, unknown>>

/** Finds the sources that a declared `expressions` key names. `rows.*.visible` names one member of every list item. */
export function propExpressions(props: Props, pattern: string) {
  const [list = '', member] = pattern.split('.*.')
  const items = props[list]
  const found: { path: (string | number)[]; source: unknown }[] = member === undefined ? [{ path: [list], source: items }]
    : Array.isArray(items) ? items.map((item: Props | null, index) => ({ path: [list, index, member], source: item?.[member] })) : []
  return found.flatMap(({ path, source }) => typeof source === 'string' ? [{ name: path.join('.'), path, source }] : [])
}
