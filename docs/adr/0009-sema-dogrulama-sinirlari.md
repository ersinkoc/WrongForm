# 0009 — Şema doğrulama sınırları

Durum: Kabul edildi

## Bağlam

04 numaralı şartname hem örnek kısaltılmış kimlikleri hem tam ULID üretimini tanımlar. Bir taslak yapısal yayın hataları taşıyabilir. Eklenti props biçimleri schema paketinin dışında tanımlanır.

## Karar

vld okuma ve migrasyon adımı DSL biçimini doğrular. Yayın denetimleri ayrı çalışır. Üretici tam kimlik üretir ve okuyucu örnekteki önekli kısa kimlikleri kabul eder. Schema bilinen DSL alanlarında çeviri denetimi yapar. Katkılar kendi props metinlerini denetler.

## Sonuçlar

Blok kopyalama id ve anahtar eşlemelerini döndürür. Builder ifadeleri bu eşlemelerle engine parser'ı üzerinden günceller.
