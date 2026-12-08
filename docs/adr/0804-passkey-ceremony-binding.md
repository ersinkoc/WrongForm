# ADR 0804 — Geçiş anahtarı doğrulama kanıtı

Durum: Kabul edildi

## Bağlam

WebAuthn kayıt ve giriş doğrulaması sunucunun ürettiği kısa ömürlü kanıta, kurulum kökenine ve ilgili oturum bağlamına bağlıdır.

## Karar

- Kurulum bir rastgele WebAuthn challenge üretir. Veritabanında SHA-256 özeti, amaç, köken, gerekiyorsa kullanıcı ve oturum ile beş dakikalık pencere tutulur.
- Kayıt etkin yönetim oturumuna, ikinci faktör bekleyen akış ilgili bekleyen oturuma bağlıdır. İlk girişin kanıtı kurulum kökeni ve giriş amacıyla sınırlıdır.
- Başarılı doğrulama ve kanıtın tüketimi aynı işlemde gerçekleşir. Eşzamanlı ikinci kullanım, farklı amaç, başka köken ve süresi bitmiş kanıt reddedilir.

## Sonuçlar

Tarayıcı yanıtı yerleşik WebAuthn doğrulayıcısına bağlanmadan önce sunucu kendi kanıt kapsamını geçerli kılar.
