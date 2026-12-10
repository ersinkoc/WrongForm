# ADR 1294 — iOS SafariDriver oturum tanısını sakla

Durum: Kabul edildi

## Bağlam

Chromium örnek formu yayımladı ve Intel koşucuda iOS 16.0 MobileSafari açıldı. SafariDriver, uzaktaki tarayıcıya bağlanırken ARM64 koşularındaki gibi zaman aşımına uğradı. Çıkış mesajı bağlantının hangi aşamada durduğunu açıklamadı.

## Karar

iOS koşusunda SafariDriver'ın `--diagnose` seçeneğini etkinleştir. GitHub koşucusu yalnız `POST /session` hatası alındığında ve Safari oturumu henüz açılmadığında tanı dosyalarını kaydeder. Tanı çıktısı yedi gün saklanır.

## Sonuçlar

Tanı dosyaları form sayfası açılmadan önceki bağlantıyı kapsar. iOS kabul ölçütleri için başarılı katılımcı akışı ve saklanan yanıt aranır.
