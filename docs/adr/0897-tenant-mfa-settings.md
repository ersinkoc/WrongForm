# ADR 0897 — Kuruluş MFA politikasını hazır yöntemlerle kaydet

Durum: Kabul edildi

## Bağlam

Kuruluş yöneticisi doğrulamayı bütün üyeler veya belirli roller için açabilir. Kaydetmeden önce seçili yöntemlerin kullanılabilirliği denetlenmelidir.

## Karar

Kuruluş yönetim oturumu revizyon koşullu olarak kuralı kaydeder. Etkin roller ve hazır sağlayıcılar doğrulanır. Kural kaydeden yöneticiyi kapsıyorsa mevcut oturum izin verilen yöntemlerden birini karşılar. SSO ve zorunlu MFA birlikteyken federasyon sonrası kullanılabilen TOTP seçili olmalıdır.

## Sonuçlar

Kuruluş varsayılanı isteğe bağlıdır. Politika güncellemeleri ağ, API anahtarı ve diğer güvenlik ayarlarını korur.
