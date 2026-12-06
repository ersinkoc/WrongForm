const signature = [0x25, 0x50, 0x44, 0x46, 0x2d]
export const maxDocumentPdfBytes = 32 * 1024 * 1024

export function isDocumentPdf(value: unknown): value is Uint8Array {
  return value instanceof Uint8Array && value.byteLength <= maxDocumentPdfBytes && signature.every((byte, index) => value[index] === byte)
}
