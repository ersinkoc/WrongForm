# ADR 0861 — SCIM yazımı ve anahtar iptalini sırala

Durum: Kabul edildi

## Bağlam

Dizin yazımı geçerli bir hizmet anahtarına bağlıdır. Aynı anda anahtar iptali veya başka bir üyelik yazımı başlayabilir.

## Karar

Geçerli aday özeti bulununca kuruluş satırını okuma için paylaşımlı, yazma için baştan yazım kilidiyle al. Ardından aynı işlemde belirtecin güncel durumunu seç. Dizin yazımı ve anahtar iptali işlem sonuna dek bu sırayı korur. Yanlış özet kuruluş satırını kilitlemez.

## Sonuçlar

Üyelik ve anahtar işlemleri arasında paylaşımlı kilidi yükseltme beklemesi oluşmaz. İptal tamamlandıktan sonra eski anahtar yeni dizin işlemi açamaz.
