# ADR 0806 — Geçiş anahtarı doğrulayıcısı

Durum: Kabul edildi

## Bağlam

Çekirdek tek kullanımlık WebAuthn kanıtının yaşam döngüsünü yönetir. İmza ve kullanıcı doğrulamasını çekirdek eklenti yapar.

## Karar

- auth-passkey eklentisi SimpleWebAuthn sunucu paketini kullanır. Sağlayıcı kaydı doğrulanmış çekirdek eklentisine ve identity:passkeys yetkisine bağlıdır.
- Kayıt keşfedilebilir kimlik bilgisi ister. Kayıt ve giriş kullanıcı doğrulamasını, beklenen kanıtı, kökeni ve kurulum alanını denetler.
- Doğrulayıcı genel kayıt başarısızlığı veya geçerli açık anahtar ve sayaç üretir. Hesap, oturum ve kimlik bilgisi kaydına çekirdek karar verir.

## Sonuçlar

Kullanıcı doğrulaması uygulamanın mevcut oturum ve MFA politikasına eklenen ayrı bir sağlayıcıdır.
