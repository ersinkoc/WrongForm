# ADR 0698 — Yeni alanın model şemasını etkin kataloğa bağla

Durum: Kabul edildi

## Bağlam

Yerel model doğru alan tipini seçse bile katalogda olmayan ayarları önerdi. Geçersiz anahtarlar düzeltme açıklamasından sonra da tekrarlandı.

## Karar

Boş form önerisinde modelin yeni alan şeması etkin katkıların tam tipini, sürümünü ve eklenti ayar şemasını kullanır. Kendi JSON Schema başvuruları olan bir ayar için mevcut genel biçim kullanılır.

## Sonuçlar

Eklenti türleri çekirdekte sabitlenmez. Kanonik işlem ve eklenti doğrulaması sunucuda aynı şekilde uygulanır.
