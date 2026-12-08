# ADR 0824 — Kuruluş girişinde iş hesabı seçeneği

Durum: Kabul edildi

## Bağlam

Kuruluş girişi parola, e-posta bağlantısı ve passkey yöntemlerini destekler. OIDC sağlayıcısı seçimi giriş yapılan kuruluşu gerektirir. Uygulama platform yönetimini ayrı giriş hedefiyle sunar.

## Karar

Kuruluş girişine Radix disclosure ile açılan iş hesabı seçeneği ekle. Paylaşılan giriş bağlantısındaki `tenant` parametresi alanı önceden doldurur. Kullanıcı kuruluşu seçer ve kullanılabilir sağlayıcıların adlarından birini seçer. İş hesabı dönüşünde yerel hedefi ve kuruluşu koru. Yönlendirme için SDK yalnız HTTPS sağlayıcı adreslerini kabul eder.

## Sonuçlar

Platform yönetimi iş hesabı seçeneğini göstermez. Parola, e-posta ve geçiş anahtarı mevcut yollarından erişilebilir. Başarısız kuruluş girişinde kullanıcı aynı ekrandan yeniden deneyebilir.
