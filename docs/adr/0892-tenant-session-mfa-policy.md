# ADR 0892 — Kuruluş MFA kuralını doğrulanmış oturum yöntemine bağla

Durum: Kabul edildi

## Bağlam

Genel hesaptaki ikinci faktör zamanı, kuruluşun izin verdiği yöntemi tek başına göstermez.

## Karar

Kuruluş seçimi, korumalı HTTP ve gerçek zaman erişimi güncel üyelik rolünü ve kuruluş kuralını okur. Etkin kural tanınan, doğrulanmış ve izinli faktör veya kullanıcı doğrulaması zorunlu birincil geçiş anahtarı ister. Kurtarma ve eski yöntemsiz doğrulama genel hesap için geçerlidir. SSO ve MFA birlikte gerektiğinde iki koşul da sağlanır.

## Sonuçlar

Kural kapsamındaki bir üye gerekli yöntemi kullanana kadar yalnız kuruluş erişimi bekler. Kurulumun isteğe bağlı varsayılanı ve tenant API anahtarı erişimi korunur. Yönetim formu ve uygun yönteme yeniden giriş sonraki adımlardır.
