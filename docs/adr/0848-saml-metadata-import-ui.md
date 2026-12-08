# ADR 0848 — SAML kurulumunda metadata taslağını göster

Durum: Kabul edildi

## Bağlam

Kimlik sağlayıcı ayarlarının çoğu IdP metadata adresinden veya XML dosyası içeriğinden alınabilir. Yönetici bağlantıyı açmadan önce değerleri inceleyebilmelidir.

## Karar

SAML ayar formunda URL ve XML içe aktarma seçenekleri sun. Başarılı aktarım kimlik sağlayıcı kimliği, giriş adresi ve sertifika alanlarını doldurur. Kaydetme mevcut form akışında açık bir işlem olarak kalır. Aktarma hataları düzenleme taslağını korur.

## Sonuçlar

Kuruluş yöneticisi SAML bağlantısını kurarken adresleri ve sertifikaları tekrar yazmadan inceleyip düzenleyebilir.
