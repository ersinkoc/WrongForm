# ADR 0950 — Hesabın mevcut yerel parolasını yenileme

Durum: Kabul edildi

## Bağlam

Parola hesabın yerel giriş yöntemidir. Aynı hesap birden çok kuruluşta etkin olabilir ve kuruluşlar ayrı uzunluk sınırları kullanabilir.

## Karar

Parola yenileme, MFA beklemeyen genel hesap oturumu, CSRF kanıtı ve mevcut parolayı gerektirir. Sunucu en yüksek etkin kuruluş sınırını yeni parolaya uygular. Eski ihlal şartı varsa yönetici güncel politikadan şartı açıkça kaldırana kadar yenileme durur. Bkz. [ADR 0951](0951-offline-compromised-password-list.md). Kimlik hesabı kilitlenir ve kayıtla aynı işlemde sır içermeyen denetim olayı yazılır.

## Sonuçlar

Oturumlar hesap güvenliğinden ayrı yönetilir. Başarıdan sonra yeni parola sonraki girişlerde kullanılır. Birleşik kimlik oturumları kuruluş kapsamını korur.
