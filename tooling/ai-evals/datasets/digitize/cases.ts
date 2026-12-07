import type { DigitizeFieldType } from '../../../../packages/schema/src/ai-digitize.ts'

export type { DigitizeFieldType }

export type DigitizeField = readonly [label: string, type: DigitizeFieldType, options?: readonly string[]]
export interface DigitizeCase {
  readonly id: string
  readonly language: 'tr' | 'en'
  readonly title: string
  readonly source: 'pdf' | 'scan'
  readonly layout: 'single' | 'columns' | 'ruled'
  readonly fields: readonly DigitizeField[]
}

export const digitizeCases = [
  { id: 'course-registration', language: 'en', title: 'Training Registration', source: 'pdf', layout: 'single',
    fields: [['Full name','text'],['Email address','email'],['Phone number','phone'],['Start date','date'],['Participant count','number'],['Comments','textarea']] },
  { id: 'new-supplier', language: 'en', title: 'New Supplier', source: 'scan', layout: 'columns',
    fields: [['Company name','text'],['Billing email','email'],['Business address','address'],['Contact phone','phone'],['Annual spend','money']] },
  { id: 'equipment-request', language: 'en', title: 'Equipment Request', source: 'pdf', layout: 'ruled',
    fields: [['Employee name','text'],['Quantity','number'],['Delivery date','date'],['Reason for request','textarea'],['Manager signature','signature']] },
  { id: 'housing-inquiry', language: 'en', title: 'Housing Inquiry', source: 'scan', layout: 'single',
    fields: [['Applicant name','text'],['Current address','address'],['Telephone','phone'],['Move-in date','date'],['Monthly budget','money']] },
  { id: 'visitor-badge', language: 'en', title: 'Visitor Badge', source: 'pdf', layout: 'columns',
    fields: [['Visitor name','text'],['Contact email','email'],['Visit date','date'],['Number of guests','number'],['Accept site rules','checkbox']] },
  { id: 'incident-report', language: 'en', title: 'Safety Incident', source: 'scan', layout: 'ruled',
    fields: [['Reporter name','text'],['Incident date','date'],['Work location','text'],['Incident narrative','textarea'],['Witness phone','phone']] },
  { id: 'expense-claim', language: 'en', title: 'Expense Claim', source: 'pdf', layout: 'single',
    fields: [['Claimant name','text'],['Receipt date','date'],['Total amount','money'],['Purchase description','textarea'],['Claimant signature','signature']] },
  { id: 'delivery-instructions', language: 'en', title: 'Delivery Instructions', source: 'scan', layout: 'columns',
    fields: [['Recipient','text'],['Delivery address','address'],['Mobile phone','phone'],['Preferred day','radio',['Monday','Wednesday','Friday']],['Special instructions','textarea']] },
  { id: 'volunteer-signup', language: 'en', title: 'Volunteer Sign-up', source: 'pdf', layout: 'ruled',
    fields: [['Volunteer name','text'],['Email','email'],['Available shifts','checkboxes',['Morning','Afternoon','Evening']],['Volunteer hours','number'],['Skills and experience','textarea']] },
  { id: 'maintenance-log', language: 'en', title: 'Maintenance Log', source: 'scan', layout: 'single',
    fields: [['Machine number','text'],['Inspection date','date'],['Inspector name','text'],['Parts used','table',['Part','Quantity']],['Notes','textarea']] },
  { id: 'library-account', language: 'en', title: 'Library Account', source: 'pdf', layout: 'columns',
    fields: [['Member name','text'],['Date of birth','date'],['Email for reminders','email'],['Postal address','address'],['Member signature','signature']] },
  { id: 'small-grant', language: 'en', title: 'Small Grant Application', source: 'scan', layout: 'ruled',
    fields: [['Project name','text'],['Contact email','email'],['Requested amount','money'],['Project summary','textarea'],['Start date','date']] },
  { id: 'appointment', language: 'en', title: 'Appointment Request', source: 'pdf', layout: 'single',
    fields: [['Name','text'],['Email address','email'],['Callback number','phone'],['Preferred date','date'],['Reason for appointment','textarea']] },
  { id: 'clinic-intake', language: 'en', title: 'Clinic Intake', source: 'scan', layout: 'columns',
    fields: [['Patient name','text'],['Date of birth','date'],['Emergency phone','phone'],['Relevant symptoms','textarea'],['Consent to contact','checkbox']] },
  { id: 'workshop-feedback', language: 'en', title: 'Workshop Feedback', source: 'pdf', layout: 'ruled',
    fields: [['Session name','text'],['Session date','date'],['Overall rating','radio',['Good','Fair','Poor']],['What worked well','textarea'],['Follow-up email','email']] },
  { id: 'etkinlik-kaydi', language: 'tr', title: 'Etkinlik Kaydı', source: 'scan', layout: 'single',
    fields: [['Ad soyad','text'],['E-posta adresi','email'],['Cep telefonu','phone'],['Katılımcı sayısı','number'],['Etkinlik tarihi','date']] },
  { id: 'masraf-talebi', language: 'tr', title: 'Masraf Talebi', source: 'pdf', layout: 'columns',
    fields: [['Çalışan adı','text'],['Harcama tarihi','date'],['Toplam tutar','money'],['Harcama açıklaması','textarea'],['Çalışan imzası','signature']] },
  { id: 'servis-talebi', language: 'tr', title: 'Teknik Servis Talebi', source: 'scan', layout: 'ruled',
    fields: [['Cihaz numarası','text'],['Telefon','phone'],['Arıza tarihi','date'],['Arıza açıklaması','textarea'],['Cihaz adedi','number']] },
  { id: 'ise-baslama', language: 'tr', title: 'İşe Başlama Formu', source: 'pdf', layout: 'single',
    fields: [['Çalışan adı','text'],['İşe başlama tarihi','date'],['İkamet adresi','address'],['İş e-postası','email'],['Çalışan imzası','signature']] },
  { id: 'depo-envanter', language: 'tr', title: 'Depo Envanteri', source: 'scan', layout: 'columns',
    fields: [['Depo adı','text'],['Sayım tarihi','date'],['Sorumlu adı','text'],['Ürün listesi','table',['Ürün','Adet']],['Açıklamalar','textarea']] },
  { id: 'ziyaretci', language: 'tr', title: 'Ziyaretçi Girişi', source: 'pdf', layout: 'ruled',
    fields: [['Ziyaretçi adı','text'],['Ziyaret tarihi','date'],['Acil telefon','phone'],['Ziyaretçi sayısı','number'],['Kuralları kabul ediyorum','checkbox']] },
  { id: 'tesis-kiralama', language: 'tr', title: 'Tesis Kiralama', source: 'scan', layout: 'single',
    fields: [['Kurum adı','text'],['Başvuru e-postası','email'],['Kiralama tarihi','date'],['Kiralama bütçesi','money'],['Ek ihtiyaçlar','textarea']] },
  { id: 'aile-iletisim', language: 'tr', title: 'Aile İletişim Bilgileri', source: 'pdf', layout: 'columns',
    fields: [['Veli adı','text'],['Veli e-postası','email'],['Ev adresi','address'],['Acil durum telefonu','phone'],['Veli imzası','signature']] },
  { id: 'gorev-degisikligi', language: 'tr', title: 'Görev Değişikliği', source: 'scan', layout: 'ruled',
    fields: [['Personel adı','text'],['Geçiş tarihi','date'],['Vardiya seçimi','radio',['Sabah','Akşam']],['Değişiklik nedeni','textarea'],['Yönetici imzası','signature']] },
  { id: 'egitim-degerlendirme', language: 'tr', title: 'Eğitim Değerlendirmesi', source: 'pdf', layout: 'single',
    fields: [['Eğitim adı','text'],['Eğitim tarihi','date'],['Geliştirme önerileri','textarea'],['İlgilendiğiniz konular','checkboxes',['Tasarım','Raporlama','Otomasyon']],['E-posta','email']] },
] as const satisfies readonly DigitizeCase[]
