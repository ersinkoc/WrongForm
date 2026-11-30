import { standardFunctions } from '@wrongform/plugin-sdk/client'
import type { FormContributionRegistries } from '@wrongform/plugin-sdk/client'

export function registerStandardFunctions(context: Pick<FormContributionRegistries, 'functions'>): void {
  for (const definition of standardFunctions) context.functions.register(definition)
}
