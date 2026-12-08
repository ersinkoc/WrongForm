# ADR 0808 — Hesap geçiş anahtarlarının saklanması

Durum: Kabul edildi

## Bağlam

WebAuthn doğrulayıcısının kalıcı açık anahtarı ve sayaç durumunu hesabın diğer cihazlarıyla birlikte yönetmesi gerekir.

## Karar

Kurulum, yalnız platform kimlik işlemlerinde erişilebilen `core.passkey_credentials` tablosunda RP kimliği başına benzersiz kimlik doğrulayıcı kimliğini, kullanıcıyı, açık anahtarı, sayaç ve zamanları saklar. Hesap ekranı yerel kayıt kimliğini, etiketi ve zamanları kullanır. Kayıt iptali satırı korur ve aynı kimlik doğrulayıcı kaydının tekrar etkinleşmesini engeller.

Doğrulama beklenen sayaç değeriyle karşılaştırılır. Pozitif ilerleyen sayaçlar ve cihazın sayaç desteği olmadığını bildiren sıfırdan sıfıra geçiş kabul edilir. Kayıt ve iptal açık anahtar veya cihaz etiketi olmadan denetlenir.

## Sonuçlar

Başka bir RP veya iptal edilmiş anahtarla doğrulama yapılamaz. Abonelik, kuruluş üyelikleri ve mevcut MFA kuralları aynı hesapta uygulanmaya devam eder.
