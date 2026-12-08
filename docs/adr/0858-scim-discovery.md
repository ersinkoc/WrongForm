# ADR 0858 — Kuruluş belirteci ile SCIM keşfi

Durum: Kabul edildi

## Bağlam

Dizin istemcisi, bağlandığı kurulumda kullanılabilen SCIM kaynaklarını ve kimlik doğrulama biçimini keşfetmelidir.

## Karar

Kurulum, onaylı çekirdek SCIM sağlayıcısından RFC 7644 keşif nesnelerini alır. İş API'si ve yönetim oturumlarından ayrı, kuruluş kapsamlı Bearer belirteci gerekir. Geçersiz giriş SCIM Error biçiminde reddedilir. Yanıtlar önbelleğe alınmaz ve yalnız kurulumun sunduğu kaynakları tanımlar.

## Sonuçlar

SCIM, oturum ve genel API anahtarı kapsamının dışındadır. Eklenti keşif sonucunu üretirken kişisel veri okumaz.
