# ADR 1300 — Katılımcı paketinde kullanılmayan şemaları ayıkla

Durum: Kabul edildi

## Bağlam

Katılımcı paketi, içe aktardığı çalışma alanı modüllerinin kullanılmayan VLD şema tanımlarını da içeriyordu. Bu kod, yayınlanan uygulamanın 120.000 bayt gzip bütçesindeki alanı tüketiyor.

## Karar

Katılımcı derlemesinde SDK, schema, engine ve workflow-engine'in derlenmiş çalışma alanı dosyalarını Vite ayrıştırıcısıyla incele. Yalnız VLD'nin `v` içe aktarımına bağlanan sınırlı şema kurucularını ve kurucu zincirlerini üst düzey değişken tanımlarında yan etkisiz olarak işaretle. Fonksiyon ve sınıf kapsamlarına inme. Vite kullanılmayan sonuçları ayıklar.

## Sonuçlar

Kullanılan şemalar ve bağımsız yan etkiler kalır. Gzip bütçesi gönderilen tüm katılımcı JavaScript dosyaları üzerinden ölçülür. Paketlenmiş form testi geçerli ve geçersiz yanıtları kapsar.
