# ADR 0710 — Yerel modelin çıktı QR ayarını açıkça göster

Durum: Kabul edildi

## Bağlam

Yerel model, çıktıdaki QR kodunu açma veya kapama isteğinde geçerli bir form ayarı üretemedi.

## Karar

Ollama öneri yönergesi, çıktı QR anahtarını `form.set`, `["print","showQr"]` yolu ve boolean değerle gösterir.

## Sonuçlar

Mevcut form ayarı, taslak doğrulaması ve kullanıcı incelemesi korunur.
