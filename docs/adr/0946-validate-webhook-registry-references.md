# ADR 0946 — Webhook teslimat başvurularını özel dizinde doğrulama

Durum: Kabul edildi

## Bağlam

Denemeler ve yeniden teslimatlar, oluşturulma ayı değişse de kuruluş ve teslimat kimliğiyle bağlanır. Bölümlü tablo bu iki sütunda küresel tekil anahtar sağlayamaz.

## Karar

Doğrulanan kopya hazırken denemelere özel teslimat kimliği başvurusu eklenir. Yeniden teslimatın kaynak başvurusu özel dizinin kendi üzerinde doğrulanır. Kısıtlar yeni yazımlarda hemen çalışır ve geçmiş satırları ayrı işlemlerde tarar.

## Sonuçlar

Mevcut tablo başvuruları geçişe kadar etkin kalır. Geçersiz ilişki komutu durdurur. Tanılama teslimat içeriğini açıklamaz.
