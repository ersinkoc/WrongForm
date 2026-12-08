# ADR 0890 — Oturumda doğrulanmış ikinci faktör

Durum: Kabul edildi

## Bağlam

Kuruluş politikası izin verilen ikinci faktörleri seçebilir. Bir oturumun doğrulama zamanı tek başına yöntemi belirlemez.

## Karar

TOTP, kurtarma kodu ve geçiş anahtarı doğrulaması yöntemi oturum belirtecinin yenilendiği işlemde saklar. Doğrulama zamanı olmayan satıra yöntem yazılamaz. Eski yöntemi bilinmeyen oturumlar boş yöntemle taşınır.

## Sonuçlar

Sonraki kuruluş politikası kayıtlı yöntemi denetleyebilir. Mevcut kullanıcı girişleri ve doğrulanmış eski oturumların davranışı korunur.
