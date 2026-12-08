# ADR 0821 — Tenant kapsamlı OIDC oturumları

Durum: Kabul edildi

## Bağlam

Aynı WrongForm hesabı birden fazla kuruluşta üye olabilir. Her kuruluş kendi OIDC sağlayıcısı için yetki verir. Bu yetki, başka kuruluşta erişim veya hesabın genel giriş faktörlerini değiştirme yetkisi vermez.

## Karar

OIDC oturumunu kuruluş, sağlayıcı kaydı ve revizyonuyla kaydet. Geçerli oturum için etkin sağlayıcı revizyonu, kuruluş, üyelik, rol ve platform yöneticisi olmayan etkin hesap gerekir. Kuruluş değişimi ve diğer üyeliklerin listelenmesi kapsam dışıdır. Yerel MFA doğrulaması sürer. TOTP ve passkey kaydı, kaldırılması ve listelenmesi için genel giriş gerekir.

## Sonuçlar

Sağlayıcı yapılandırması değiştiğinde eski OIDC oturumları geçersiz olur. Kuruluş üyeliğinin kaldırılması ve askıya alma da aynı sonucu verir. Parola, sihirli bağlantı ve passkey oturumları kendi mevcut kapsamlarını kullanır.
