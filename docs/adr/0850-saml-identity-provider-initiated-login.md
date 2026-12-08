# ADR 0850 — Sağlayıcı portalından başlatılan SAML girişi

Durum: Kabul edildi

## Bağlam

Kimlik sağlayıcı portalından gönderilen SAML yanıtında WrongForm'un ürettiği bir istek kimliği bulunmaz. Statik portal bağlantısı kullanmak isteyen kuruluşlar için isteğe bağlı giriş yolu gerekir.

## Karar

Kuruluş yöneticisi, sağlayıcı başına varsayılan kapalı giriş yolunu açabilir. Ayrı uç yalnız güvenilen sertifikayla imzalanmış yanıt ve assertion, beklenen sağlayıcı, kitle, alıcı ve geçerlilik süresiyle çalışır. İstek kimliği taşıyan yanıt normal SP akışına aittir. [OASIS SAML V2.0 profilleri, §4.1.5](https://docs.oasis-open.org/security/saml/v2.0/saml-profiles-2.0-os.pdf). Sağlayıcı ve assertion kimliği özeti atomik olarak bir defa kaydedilir. İmzalanmış kimlik doğrulanmış kuruluş e-posta alanında olmalıdır.

Tek kullanımlık, kısa ömürlü, şifreli giriş taslağı tarayıcıya bağlanır. WrongForm üzerinde hesap ve kuruluş gösterilir. Kullanıcı aynı tarayıcıda açıkça onayladıktan sonra sağlayıcının güncel ayarı, rol ve MFA politikası uygulanır. Onaydan önce hesap veya oturum değişmez. Hedef sabit WrongForm yolu olur. Tarayıcı formunun gönderimi aynı kökeni ve onay kanıtını birlikte doğrular. Belge yönlendiren adresi paylaşmaz; tarayıcı bu nedenle `Origin: null` gönderirse `Sec-Fetch-Site: same-origin` gerekir. [MDN Referrer-Policy](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Referrer-Policy).

## Sonuçlar

Portal başlangıcı açıkça yetkilendirilen sağlayıcılarla sınırlı olur. Mevcut SP akışı istek kimliği ve tarayıcı bağını korur.
