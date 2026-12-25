# ADR 1686: Kurulumu tek konteynerde hazırla

Durum: Kabul edildi

## Bağlam

Compose kurulumu anahtarları ve veritabanını iki ayrı başlangıç servisinde hazırlar. NineDeploy gibi platformlar repodaki `Dockerfile`'ı derler, tek konteyner çalıştırır ve yönettikleri PostgreSQL'i `DATABASE_URL` ile bağlar. İmaj bu ortamda ek adım olmadan açılamıyordu.

## Karar

- İmajın giriş betiği, komut `serve` ise ve `DATABASE_URL` doluysa önce kurulumu hazırlar: anahtarları üretir, migration'ları uygular, rolleri ve ayar dosyasını yazar. `DATABASE_URL` boşsa davranış değişmez, bu yüzden Compose ve Helm etkilenmez.
- Uygulama havuzunun adresi olan `WRONGFORM_DATABASE_URL` ayrı kalır. `DATABASE_URL` kurulum bağlantısıdır ve sunucu sürecinin ortamından silinir.
- `/var/lib/wrongform` bir bağlama noktası değilse konteyner başlamaz. Anahtarlar konteynerle birlikte silinir ve saklanan sırlar bir daha çözülemezdi.
- Veritabanı kurulmuş, fakat volume'da ana anahtar yoksa yeni anahtar üretilmez ve konteyner başlamaz.
- `.ninedeploy.yml` portu, sağlık adresini ve `wrongform-db` veritabanını bildirir.
- PostgreSQL uygulama imajına konmaz. Yedekleme, sürüm yükseltme ve sağlık denetimi platformun yönettiği veritabanında kalır.

## Sonuçlar

- Kurulum kullanıcısı süper kullanıcı olmalıdır. İlk migration `BYPASSRLS` yetkili rol oluşturur.
- Kurulum bağlantısı Compose'da olduğu gibi volume'da 0600 izinli dosyada durur.
- PDF işleyici bu kurulumda yoktur. Onay verilen özel ağ adresi Compose'a aittir.
