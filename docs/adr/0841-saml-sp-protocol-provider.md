# ADR 0841 — SAML hizmet sağlayıcısı protokolü

Durum: Kabul edildi

## Bağlam

Kuruluş SAML girişinde tarayıcı kimlik sağlayıcısına yönlendirilir. Yanıtın sağlayıcı, uygulama ve giriş denemesiyle ilişkisi doğrulanmalıdır.

## Karar

Birinci parti SAML sağlayıcısı, kuruluşun açıkça yapılandırdığı imza sertifikasıyla SAML yanıt ve assertion imzalarını doğrular. SAML isteği kimliği ve RelayState sunucuya döner. Başlatılan girişin geri dönüşü yalnız aynı istek kimliğini kabul eder. Assertion için hedef, audience ve sağlayıcı eşleşir. Üç dakikalık saat sapmasına izin verilir ve istek geçerliliği beş dakikadır. Yerel test dışında giriş ve dönüş URL'leri HTTPS kullanır.

## Sonuçlar

Eklenti giriş veya oturum kaydı tutmaz. Uygulama durum kaydını kuruluş kapsamında bir kez tüketir. İstek üretimi, imza doğrulaması ve SP metadata oluşturma eklentide kalır.
