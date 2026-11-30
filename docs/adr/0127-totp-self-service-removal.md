# 0127 — TOTP faktörünün kullanıcı tarafından kaldırılması

Durum: Önerildi

## Bağlam

API şartnamesindeki `DELETE /api/v1/me/totp` için kaldırma kanıtı, zorunlu MFA ve kayıt saklama davranışı tanımlanmalıdır.

## Karar

- Geçerli yönetim oturumu, bağlı CSRF ve kullanılmamış güncel TOTP kodu gerekir. Oturumda önceki MFA doğrulaması veya kurtarma kodu tek başına yeterli değildir.
- Faz 1’de kaldırmayı engelleyen kurulum politikası `security.mfaRequiredForPlatformAdmins` ayarına tabidir. Ayar etkinse platform yöneticisinin isteği reddedilir. Platform API uçları MFA doğrulaması ister.
- Faz 7’de P7-T05 kapsamındaki tenant politikaları, hesabın bütün aktif tenant üyelikleri ve bu üyeliklerin rolleri üzerinden değerlendirilir. Bu politikalardan biri MFA gerektiriyorsa bütün tenant seçimlerinde istek reddedilir.
- Mevcut TOTP kodu doğrulama kotası kaldırma için de geçerlidir.
- İzinli işlem hesap kilidi altında etkin faktör kaydını ve uygulamanın sakladığı şifreli sır ile kurtarma kodu özetlerini siler. Tüm oturumlar aynı transaction'da iptal edilir ve denetim olayı kaydedilir. Yanıt yönetim cookie'lerini sona erdirir.

## Sonuçlar

Bir hesap faktörü kaldırdıktan sonra yeniden giriş yapar. Faktör sırrı denetim kaydına girmez. Zorunlu MFA ve güvenlik denetimleri korunur. Veri silme kararı uygulanmadan önce insan onayı gerektirir.
