# ADR 0817 — OIDC kimlik iddiasının doğrulanması

Durum: Kabul edildi

## Bağlam

Kuruluşun yapılandırdığı OIDC sağlayıcısı, oturumdan önce doğrulanmış bir kullanıcı kimliği vermelidir.

## Karar

Çekirdek `auth-oidc` eklentisi kod akışını `openid-client` ile yürütür. Başlangıç ve değişim aynı HTTPS sağlayıcısını, izin verilen hedef kökenlerini, geri çağrı adresini, PKCE ve nonce kanıtını kullanır. Sağlayıcının kimlik belirteci yayımladığı açık anahtarla doğrulanır.

Kurulum, onaylı HTTP taşımasını sağlar. Eklenti doğrulanmış sağlayıcı, konu ve kimlik iddialarını döndürür. OAuth erişim veya yenileme belirteci üyelik katmanına aktarılmaz.

## Sonuçlar

Üyelik ve oturum kararları doğrulanmış kimlik sonucunu kullanabilir. Sağlayıcı kaydı ve gerçek bağlantı ayrı bir yönetim akışında etkinleştirilir.
