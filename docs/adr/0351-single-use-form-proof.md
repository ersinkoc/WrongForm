# ADR 0351 — Form başlatma kanıtını tek kullanımlık yap

Durum: Kabul edildi

## Bağlam

Form ayarındaki düşük ve yüksek proof-of-work seviyesi, geçerli bağlantıyla yeni bir oturum kurulmadan önce uygulanır. İki eşzamanlı isteğin aynı kanıtı kullanması engellenir.

## Karar

Sunucu 16 rastgele bayt üretir ve tenant, bağlantı, yayın sürümü, zorluk, iki dakikalık süre ve challenge değerini kurulum anahtarından türetilen HMAC ile bağlar. Doğrulayıcı Web Crypto kullanır. Bkz. [RFC 2104](https://www.rfc-editor.org/rfc/rfc2104) ve [Web Cryptography](https://www.w3.org/TR/webcrypto/#hmac). Tarayıcı Web Worker’da 16 baytlık challenge ve 32 bit büyük uçlu nonce üzerinde SHA-256 arar. Bkz. [FIPS 180-4](https://csrc.nist.gov/pubs/fips/180-4/upd1/final). Düşük zorluk 16, yüksek zorluk 20 öncü sıfır bit ister.

`antiabuse` eklentisi doğrulanmış kanıtın işaretini kendi tenant kapsamındaki KV alanında 10 dakika tutar. `setIfAbsent` eksik veya süresi bitmiş aynı anahtara atomik olarak yazar. Başarıyla işaretlenen kanıt tekrar kullanılamaz. Challenge uç noktası kişisel bağlantı kanıtını `Authorization` başlığından alır. Kanıt doğrulayıcısı birinci parti eklenti hizmeti olarak kayıt olur. Hizmet yalnız proof-of-work amaçlı türetilmiş anahtarı alır.

## Sonuçlar

Koruması kapalı form ek istek yapmadan açılır. Koruma etkinse istemci çalışmayı ayrı iş parçacığında yapar ve bekleme durumu erişilebilir biçimde gösterilir. Açık form belgesi etkin zorluğu bildirir. Worker en çok 30 saniye çalışır ve sonuçta kapanır. Sunucu geçersiz veya kullanılmış kanıt yanıtı verirse istemci bir kez yeni challenge alır. Bağlantı veya arama hatasında kullanıcı aynı formu yeniden açabilir.
