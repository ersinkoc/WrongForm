# ADR 0784 — Üye iş akışı e-postaları

Durum: Kabul edildi

## Bağlam

Üyeler tarayıcı açık olmasa da atama, hatırlatma, eskalasyon ve çalıştırma hatalarını öğrenebilmelidir.

## Karar

Hesap sahibi varsayılanı kapalı e-posta kanalını açabilir. Bildirim olayından uygun alıcı başına kalıcı e-posta işi çıkar. SMTP işçisi güncel üyeliği, izni, kanal tercihini ve görev durumunu yeniden doğrular. E-posta yalnız giriş gerektiren yönetim bağlantısı ve bildirim türü taşır.

## Sonuçlar

E-posta ve uygulama içi kanal ayrı çalışır. Mevcut SMTP taşıması kullanılır. Ham yanıt, alıcı adresi ve kimlik kanıtı olay yüküne yazılmaz.
