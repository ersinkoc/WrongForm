# ADR 0853 — Kuruluş ayarlarında SCIM anahtarı yönetimi

Durum: Kabul edildi

## Bağlam

Bir kuruluş yöneticisi insan hesabının parolasını paylaşmadan dizin eşitleme istemcisine hizmet anahtarı verebilmelidir.

## Karar

Oturumla doğrulanan yönetici, kuruluş kapsamında SCIM anahtarı oluşturabilir ve iptal edebilir. Liste yalnız üstveri döndürür. Oluşturma yanıtı tam anahtarı gösterir ve önbelleğe alınmaz. Oluşturma tekrarları için normal 24 saatlik istek kaydında belirteç, kuruluş, aktör ve SCIM anahtarına bağlı şifreli zarf olarak tutulur. Kalıcı SCIM anahtar kaydında yalnız özet bulunur.

## Sonuçlar

Normal API anahtarı SCIM kimlik bilgisine dönüşmez. Başka kuruluş anahtarının listelenmesi veya iptali mümkün değildir.
