# ADR 0509 — Tasarlanmış şablon modelinin sınırları

Durum: Kabul edildi

## Bağlam

Sürümlenmiş şablonlar farklı bloklarla iç içe düzenlenebilir. Biçimler, dosya kaynakları ve ölçüler aynı sözleşmeyle doğrulanmalıdır.

## Karar

Standart bloklar vld ayrımlı birleşimiyle doğrulanır. Eklenti bloğunun türü ad alanlıdır ve özellikleri JSON değerleridir. Metin stili sabit biçim alanları ve RGB renk kabul eder. Kâğıt, yön, kenarlar, alan anahtarları ve yerelleştirilmiş metin için mevcut SDK şemaları kullanılır.

Şablon en çok sekiz kat derinliğinde ve toplam 400 blok içerir. Her blok listesi en çok 100 öğe içerir. Yerleşim sütunu sayısı genişlik sayısıyla eşleşir. Sütun ve tablo genişlikleri pozitif olur ve toplamları 100'dür.

## Sonuçlar

Model saklama, editör ve oluşturma için ortak doğrulama sağlar. Bu aşamada model özel çalışma alanı paketinden derlenir. Eklenti dağıtımı oluşturucunun sunucu bildirimiyle birlikte tamamlanır. İfadelerin bağlama göre değerlendirilmesi P4-T06'nın sonraki bölümündedir.
