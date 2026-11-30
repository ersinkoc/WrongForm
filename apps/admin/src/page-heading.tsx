import { useEffect } from 'react'

export function PageHeading({ children, view = children }: { readonly children: string; readonly view?: string }) {
  useEffect(() => {
    document.title = `${view} | WrongForm`
    return () => { document.title = 'WrongForm' }
  }, [view])
  return <h1>{children}</h1>
}
