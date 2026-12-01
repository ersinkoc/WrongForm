# 0132 — TOTP kurulumu için yerel QR kodu

Durum: Kabul edildi

## Bağlam

TOTP kurulumunda telefonun doğrulama uygulaması, sunucunun verdiği `otpauth://` adresini QR kodundan okuyabilir. Bu adres bekleyen faktör sırrını taşır.

## Karar

- `@wrongform/ui`, QR Code Model 2 için byte modu, UTF-8 ECI ve L hata düzeltme düzeyiyle bir modül matrisi üretir. Bu üretici Faz 3 ve 4’teki bağlantı kodlarında da kullanılabilir.
- Yönetim ekranı matrisi tarayıcıda canvas üzerine dört modül kenar boşluğuyla çizer. URI ve doğrulama sırrı için mevcut kurulum isteği kullanılır.
- Tarama yanında elle giriş anahtarı ve `otpauth://` bağlantısı sunulur.

## Sonuçlar

Kamera ile hesap ekleme ve elle giriş aynı kurulum sırrını kullanır. Kod üretimi yeni bir servis, ağ isteği veya runtime bağımlılığı gerektirmez.
