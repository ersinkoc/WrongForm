import { v } from '@oxog/vld'

const text = v.string().min(1).max(250)
const buyer = v.strictObject({
  buyer_name: text,
  buyer_surname: text,
  identity_number: v.string().min(1).max(32),
  email: v.string().max(254).email(),
  phone: v.string().regex(/^\+[1-9]\d{6,14}$/u),
  address: v.string().min(1).max(1024),
  city: text,
  country: text,
})
export const validatedBuyer = buyer.refine(value => value.buyer_name.length + value.buyer_surname.length < 250, 'Buyer name is too long')

export const buyerFieldLabels = {
  buyer_name: { en: 'First name', tr: 'Ad' },
  buyer_surname: { en: 'Last name', tr: 'Soyad' },
  identity_number: { en: 'Identity number', tr: 'Kimlik numarası' },
  email: { en: 'Email', tr: 'E-posta' },
  phone: { en: 'Mobile number', tr: 'Cep telefonu' },
  address: { en: 'Billing address', tr: 'Fatura adresi' },
  city: { en: 'City', tr: 'Şehir' },
  country: { en: 'Country', tr: 'Ülke' },
} satisfies Record<keyof typeof buyer.shape, Record<'en' | 'tr', string>>
