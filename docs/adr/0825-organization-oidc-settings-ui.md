# ADR 0825 — Kuruluş ayarlarında OIDC yapılandırması

Durum: Kabul edildi

## Bağlam

Kuruluş yöneticileri kimlik sağlayıcısı ayarlarını yönetim API'siyle kaydedebilir. Kimlik sağlayıcısına tanıtılacak geri çağrı adresi ve çalışanlarla paylaşılacak giriş bağlantısı günlük kurulum için gereklidir.

## Karar

Kuruluş ayarlarına OIDC yapılandırma kartı ekle. Yeni sağlayıcı devre dışı başlar. Yönetici kayıtlı sağlayıcıyı ETag ile düzenler ve etkinleştirir. Parola alanı yalnız yeni sır girildiğinde gönderilir. Yerel roller seçim listesiyle gösterilir. Rol kuralı düzenlemesi var olan çalışma alanı izinlerini korur. Geri çağrı adresi kayıt kimliğinden oluşturulur.

## Sonuçlar

Yönetici oluşturma, kimlik sağlayıcısı tarafında geri çağrıyı kaydetme ve etkinleştirmeyi ekrandan tamamlayabilir. Çalışanlar kuruluşu önceden seçen adresi kullanabilir.
