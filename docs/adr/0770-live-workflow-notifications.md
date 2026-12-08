# ADR 0770 — Görev bildirimleri için canlı yenileme

Durum: Kabul edildi

## Bağlam

Atanmış görevler ve okundu durumu sekme açık kaldığında da güncellenmelidir.

## Karar

- Bildirim işlemi commit olduğunda Postgres kuruluş ve alıcı üye için geçersizleme sinyali yayınlar.
- Geçit mevcut WebSocket üzerinde aynı kuruluş ve üyenin etkin oturumunu yeniden doğrular. İletilen frame yalnız yenileme türünü taşır.
- İlk abonelik ve yeniden bağlanma aynı yenilemeyi tetikler. Tarayıcı mevcut izin denetimli bildirim API'sini kullanır.

## Sonuçlar

Bildirim listesi ve okunmamış sayacı açık sekmelerde güncellenir.
