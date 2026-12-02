# ADR 0348 — Özel dosya bağlantısının kapsamını imzala

Durum: Kabul edildi

## Bağlam

Dosya deposu özel kalır. Yetkili istemci uygulamanın aynı dosya için beş dakikaya kadar kullanılabilecek bir adresini alabilir.

## Karar

Uygulama anahtarından dosya adreslerine özgü HKDF-SHA-256 anahtarı türetilir. [HMAC](https://www.rfc-editor.org/rfc/rfc2104) dosya kimliğini, tenant kimliğini, son UNIX saniyesini ve sunum biçimini kapsar. `/files/:id?exp&sig` adresi kurulumun public kökeninde oluşturulur. `sig`, tenant, sunum biçimi ve Base64URL özeti içerir. Özet sabit zamanlı karşılaştırılır.

Geçerli imza dosya kapsamını belirler. Sunucu erişim sırasında aynı tenant altında güncel `clean` dosyayı tekrar okur. Erişimi kaldırılan veya karantinadaki dosya, imza ömrü içinde de içerik vermez.

Sunucu [tek HTTP bayt aralığını](https://www.rfc-editor.org/rfc/rfc9110.html#name-range-requests) destekler. [Dosya adı](https://www.rfc-editor.org/rfc/rfc6266) ASCII yedek ad ve UTF-8 `filename*` ile gönderilir. Sunum varsayılan olarak `attachment` olur. `inline` JPEG, PNG, GIF, WebP ve PDF ile sınırlıdır. Yanıtta `sandbox`, `nosniff` ve `private, no-store` uygulanır.

## Sonuçlar

İmza, yalnız kapsadığı dosya ve sunum biçimi için kullanılabilir. Dosya adı ve oturum bearer kanıtı adres içinde bulunmaz.
