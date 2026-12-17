export const verificationMessages = {
  en: {
    title: 'Document verification', lookingUp: 'Looking up the document…', valid: 'Valid document', revoked: 'Revoked document',
    missing: 'Document not found', unavailable: 'Could not verify the document. Please try again.',
    limited: 'Too many verification requests. Wait a few minutes and try again.',
    response: 'Response number', created: 'Document date', fingerprint: 'SHA-256 fingerprint', signed: 'Digital signature recorded',
    compare: 'Compare your PDF', privacy: 'The file stays on this device. Only its SHA-256 fingerprint is sent.',
    choose: 'Choose PDF', checking: 'Checking PDF…', matches: 'This PDF matches the original document.',
    mismatch: 'This PDF does not match the original document.', revokedMatch: 'This PDF matches, but the document was revoked.',
    invalidFile: 'Choose a PDF file up to 32 MB.', retry: 'Try again',
  },
  tr: {
    title: 'Belge doğrulama', lookingUp: 'Belge kaydı aranıyor…', valid: 'Geçerli belge', revoked: 'İptal edilmiş belge',
    missing: 'Belge bulunamadı', unavailable: 'Belge doğrulanamadı. Tekrar deneyin.',
    limited: 'Çok fazla doğrulama isteği gönderildi. Birkaç dakika bekleyip tekrar deneyin.',
    response: 'Yanıt numarası', created: 'Belge tarihi', fingerprint: 'SHA-256 özeti', signed: 'Dijital imza kaydı',
    compare: 'Elinizdeki PDF’yi karşılaştırın', privacy: 'Dosya bu cihazda kalır. Yalnızca SHA-256 özeti gönderilir.',
    choose: 'PDF seç', checking: 'PDF kontrol ediliyor…', matches: 'Bu PDF, özgün belgeyle eşleşiyor.',
    mismatch: 'Bu PDF, özgün belgeyle eşleşmiyor.', revokedMatch: 'Bu PDF eşleşiyor ancak belge iptal edilmiş.',
    invalidFile: '32 MB veya daha küçük bir PDF seçin.', retry: 'Tekrar dene',
  },
} as const

export type VerificationLanguage = keyof typeof verificationMessages
