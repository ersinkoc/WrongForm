# ADR 0326 — Doldurma temasını belge köküne uygula

Durum: Kabul edildi

## Bağlam

Doldurma bootstrap'ı tenant marka renklerini ve form temasını taşır. Alanlar ve portal pencereleri aynı görsel ayarları kullanmalıdır.

## Karar

Runtime, ortak UI tema şemasında tanınan palet, mod, font, köşe ve yoğunluk değerlerini doğrular. Tenant markası açık paletin varsayılanını sağlar. Mevcut tek palet açık modda çalışır. Doğrulanan açık ve koyu paletler sistem modunu destekler. Geçersiz ayar grubu varsayılana düşer.

Doğrulanan token'lar belge köküne uygulanır. Form genişliği ve başlangıca hizalama güvenli düzen değerlerinden gelir. Arka plan rengi paletle uygulanır. Özel CSS ve görsel temalar §2.12'deki ayrı tema görevine bağlıdır.

## Sonuçlar

Alanlar ve dialoglar paylaşılan tema değerlerini alır. Tema verisi çalıştırılabilir CSS kuralı olarak değerlendirilmez.
