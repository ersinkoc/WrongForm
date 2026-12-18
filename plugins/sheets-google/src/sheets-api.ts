import { v } from '@oxog/vld'

export const sheetsApi = 'https://sheets.googleapis.com/v4/spreadsheets/'
export const spreadsheetId = v.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/u)
export const accessToken = v.string().max(8192).regex(/^[A-Za-z0-9_.~+/-]+=*$/u)
export const sheetInteger = v.number().int().nonnegative().max(2_147_483_647)
