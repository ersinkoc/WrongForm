# ADR 0847 — Kimlik sağlayıcı metadata'sını taslağa aktar

Durum: Kabul edildi

## Bağlam

Yönetici SAML sağlayıcısının kimliğini, giriş adresini ve imza sertifikalarını elle girebilir. Sağlayıcı metadata'sı bu bilgileri birlikte sunar.

## Karar

Kuruluş yönetim ucu tek SAML 2.0 IdP tanımını XML ya da HTTPS kaynağından okur. Uzak kaynak, adresi doğrulanmış genel ağ bağlantısından yönlendirmesiz ve boyut sınırıyla alınır. XML belge türü ve varlık bildirimleri kapalıdır. Uygulama yalnız HTTP-Redirect giriş adresini ve geçerli imza sertifikalarını taslak olarak döndürür.

## Sonuçlar

Yönetici sağlayıcıyı kaydetmeden önce seçilen adres ve sertifikaları inceleyebilir. Metadata okuma mevcut yapılandırmayı veya oturumları değiştirmez.
