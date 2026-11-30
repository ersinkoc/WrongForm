# 0125 — Giriş yöntemlerinin keşfi

Durum: Kabul edildi

## Bağlam

Yönetim ekranı e-posta bağlantısını dağıtımda teslim kanalı olup olmadığına bakmadan gösteriyordu. Parola sağlayıcısı da eklenti kurulumuna bağlıdır.

## Karar

- Anonim `GET /api/v1/auth/providers`, `{ providers }` ile etkin birincil yöntemleri `password`, `magic-link` sırasında döndürür. Her iki yöntem de ilgili çekirdek eklentisinin hazır olmasını gerektirir. E-posta bağlantısı, çalışma zamanında doğrulanmış platform bildirim kanalını da gerektirir.
- Faz 1 yöntemleri kurulum kapsamındadır. İsteğe bağlı `tenant` parametresi tenant slug biçimine göre doğrulanır. Bu fazda tenant ve hesap kaydı sorgulanmaz. Tenant'a özgü SSO yöntemleri Faz 7'de eklenir.
- Tarayıcı tek yöntemi doğrudan gösterir. İkisi hazırsa parola varsayılandır ve kullanıcı e-posta seçeneğine geçebilir. İkinci faktör doğrulaması mevcut challenge üzerinden ilerler.

## Sonuçlar

Yanıt önbelleğe alınmaz ve bildirim ayarı ya da hesap bilgisi taşımaz. Teslim ayarı okunamazsa e-posta yöntemi listelenmez, hazır parola yöntemi kullanılabilir kalır.
