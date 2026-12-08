# ADR 0812 — Parola ve e-posta bağlantısından sonra geçiş anahtarı

Durum: Kabul edildi

## Bağlam

MFA bekleyen hesap sahipleri önceden kaydettiği bir geçiş anahtarını ikinci faktör olarak kullanabilmelidir.

## Karar

Oturum açılırken birincil yöntem kaydedilir. Parola veya e-posta bağlantısıyla açılan ve MFA bekleyen oturum, kendi hesabının geçiş anahtarlarıyla eşleşirse WebAuthn seçeneklerini alır. Birincil yöntemi geçiş anahtarı olan oturum doğrulama uygulaması veya kurtarma koduyla devam eder. Yöntemi kaydedilmemiş önceki oturumlar mevcut doğrulama akışında kalır.

İkinci faktör doğrulaması oturum, hesap, origin, RP ve etkin anahtarı birlikte bağlar. Başarıda kanıt tüketilir, sayaç yazılır, oturum belirteci yenilenir ve MFA denetimi aynı işlemde kaydedilir.

## Sonuçlar

Kayıtlı hesap, girişte ikinci faktörü seçebilir. Aynı birincil yöntem kendi MFA doğrulaması olarak tekrar kullanılamaz.
