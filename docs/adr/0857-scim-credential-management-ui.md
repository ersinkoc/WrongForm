# ADR 0857 — Kuruluş ayarlarında SCIM anahtarlarını yönet

Durum: Kabul edildi

## Bağlam

Kuruluş yöneticisi dizin anahtarını yönetim konsolundan üretip kopyalamalı ve gerektiğinde iptal edebilmelidir.

## Karar

Kuruluş Genel ayarlarında açılır bir dizin anahtarı bölümü kur. Ad ve isteğe bağlı sona erme zamanı al. Başarılı istekten gelen tam belirteci yalnız kopyalama penceresinin belleğinde tut. Liste ön ek, durum ve kullanım zamanını gösterir. İptal açık onay ister. Kuruluş değişimi bileşenin belleğini sıfırlar.

## Sonuçlar

Dizin anahtarı kuruluş ayarlarında diğer kimlik işlemleriyle birlikte yönetilir. Tam anahtar tarayıcının kalıcı deposuna yazılmaz.
