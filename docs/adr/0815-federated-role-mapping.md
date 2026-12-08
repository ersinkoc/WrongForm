# ADR 0815 — Birleşik kimlikte rol eşlemenin sırası

Durum: Kabul edildi

## Bağlam

OIDC, SAML ve SCIM aynı rol eşleme sözleşmesini kullanır. Sağlayıcı bir kullanıcı için birden çok grup bildirebilir.

## Karar

Eşleme imzalı veya doğrulanmış kaynak verisinde doğrudan belirtilen niteliği okur. Claim tek metin, grup ise metin dizisi olarak eşleştirilir. Değerler birebir karşılaştırılır. Yapılandırmanın ilk eşleşen kuralı rol ve çalışma alanı izinlerini birlikte belirler. Eşleşme yoksa yalnız açıkça tanımlanan varsayılan yerel rol uygulanır.

Uygulanabilir izinler çekirdek izin kataloğundan alınır. Yerel rolün ve çalışma alanının kuruluş kapsamında mevcut olması, üyelik yazan işlemde doğrulanır.

## Sonuçlar

Aynı sağlayıcı verisi, grup listesinin sırasından bağımsız olarak aynı yapılandırılmış sonucu verir.
