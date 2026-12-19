# ADR 1644 — XML ayrıştırma ve bellek güvenliği kanıtı

Durum: Kabul edildi

## Bağlam

ASVS 1.2.7 XPath sorgu kullanımını, 1.4.1 ise bellek işlemlerini kapsar. Doğrudan uygulama kodu ve paketlenen bağımlılıklar ayrı incelenir.

## Karar

Birinci parti SAML kodu XML'i ayrıştırır ve sabit alanları okur. XPath bağımlılıkları SAML kitaplığı ve XML bağımlılıkları üzerinden gelir. Tenant betikleri, çekirdeğin bellek ve yığın sınırı uyguladığı WASM konuğunda çalışır.

## Sonuçlar

ASVS kaydı birinci parti sınırları ve testleri içerir. XPath çağrı noktalarının bağımlılık incelemesi ve yerel bileşenlerin bellek güvenliği açık kalır. Konuk kaynak sınırları yalnız çalıştırma sınırı için kanıt sağlar.
