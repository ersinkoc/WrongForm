# ADR 0941 — Denetim yazımının iki tablo düzeniyle uyumu

Durum: Kabul edildi

## Bağlam

Denetimin kaynak olay kısıtı aylık bölümler arasında özel kimlik diziniyle korunur. PostgreSQL bölüm anahtarını içermeyen bir tekil kısıtı etkin bölümlü tabloda kullanamaz.

## Karar

Çekirdek, denetimi çağıranın mevcut rolüyle çalışan `core.write_audit_record` üzerinden ekler. Yinelenen kaynak olayın eski tablo veya kimlik dizini kısıt ihlali aynı idempotent sonucu verir. Diğer hatalar geri döner. Kaynak olay ekleme, sıra atama ve zincir yazımı bir işlemdedir.

## Sonuçlar

Bu yazım yolu etkin tablo değişmeden önce kurulup dağıtılabilir. Mevcut RLS yazım koşulları ve özel kimlik dizininin erişim izinleri korunur.
