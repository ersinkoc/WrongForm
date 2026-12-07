# ADR 0739 — Akış bağlantısı ve yerleşim düzenleme

Durum: Kabul edildi

## Bağlam

Tasarımcı işlem sırasını bağlarken adım ayarını ve kayıtlı yerleşimi korumalıdır.

## Karar

Bağlantılar seçili adımın sıralı sonuç kuralları olarak düzenlenir. Bitiş hedefi ve koşul, bağlantı alanlarıdır. Görsel düzen mevcut katmanlı yerleşimi kullanır. İşaretçi ve klavye aynı adım konumuna yazar; otomatik yerleşim seçildiğinde kayıtlı konumlar taslaktan kaldırılır.

## Sonuçlar

Bağlantı ve yerleşim taslakla birlikte atomik kaydedilir. Yayımlanabilirlik ayrı grafik denetiminden geçer.
