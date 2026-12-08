# ADR 0888 — Kuruluş betiklerinin değişmez sürümleri

Durum: Kabul edildi

## Bağlam

Betik düzenlemeleri bağlı formun yayımlanmış davranışını değiştirmemeli. Tür ve ada göre tekillik ile değişmez kaynak sürümleri ayrı saklanmalı.

## Karar

Betik başlığı kuruluş ve tür kapsamında sabit kimlik ve tekil ad taşır. Kaynaklar eklemeli sürüm tablosunda tutulur, sınır ve SHA-256 veritabanında doğrulanır. Uygulama rolü sürüm satırlarına güncelleme veya silme yapamaz. Form yayınında betik kimliği ile tamsayı sürüm kilitlenir.

## Sonuçlar

Düzenlenen betik önceki kaynağı korur. Aynı adın farklı türleri yayında karışmaz. Eski yayınların betik kilidi boş kalır.
