# ADR 0571 — Toplu PDF çıktısını akışla birleştirme

Durum: Kabul edildi

## Bağlam

Yüzlerce yanıtın PDF sayfalarını tek dosyada tutmak, çıktı baytlarının bellekte birikmesine yol açabilir.

## Karar

Belge servisi pdf-lib ile tek kaynak PDF’nin sayfalarını ve kaynaklarını kopyalar. Her kaynağın nesneleri kaynağın yerel referanslarından çıktı numaralarına çevrilir ve sırasıyla yazılır. Çapraz referans kayıtları özel geçici dosyaya gider. Sayfa grupları giriş sırasını korur ve birleştirme en çok 1.000 belge kabul eder. Klasik PDF referans tablosunun on basamaklı bayt adresi çıktı sınırını belirler.

## Sonuçlar

Geçici dizin iptalde ve tamamlanmada kapanır. Bellekte tek kaynak belge ve sınırlı sayfa grubu bilgisi tutulur. Birleşik çıktı standart PDF okuyucularında açılır.
