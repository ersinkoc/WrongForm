# ADR 1562 — İsteğe bağlı RFC 3161 uç noktası

Durum: Önerildi

## Bağlam

PAdES işçisi yerel imzaları üretir. Zaman damgası doğrulayıcısı ve PDF birleştirme sentetik bir yetkiliyle otomatik kanıta sahiptir; üretim onaylı bir teslim ve güven politikası gerektirir.

## Karar

Kurulum yöneticisi tam olarak bir genel HTTPS TSA adresi yapılandırır ve imzalayan sertifikasını sabitler. Zaman damgalı imza sağlayıcısı yayımlanmış şablonda ayrıca seçilir. Ağ erişimi mevcut genel ağ kısıtlarıyla sınırlıdır; yönlendirme reddedilir ve özel adreslere istek gönderilmez. RFC 3161 sorgusu imza izini ve nonce içerir. Belge, kimlik ve kuruluş kayıtları yerelde kalır. Yanıt, sabitlenen sertifikaya karşı ADR 1410 ile doğrulanır.

## Sonuçlar

Uç nokta yapılandırılana kadar bağlantı kapalıdır. Onaylı uç nokta veya doğrulanmış belirteç yoksa zaman damgalı işler yayımlanmadan önce başarısız olur. Daha önce yayımlanmış yerel imza ilkeleri yerel imzalamayı sürdürür. Dış servis kararı insan onayı gerektirir.

[RFC 3161 HTTP taşıması](https://www.rfc-editor.org/rfc/rfc3161.html#section-3.4)
