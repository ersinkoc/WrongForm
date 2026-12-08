# ADR 0917 — Kuruluş oturumunda hareketsizlik süresi

Durum: Kabul edildi

## Bağlam

Bir yönetim oturumu genel hesapta ve birden fazla kuruluşta kullanılabilir. Hareketsizlik süresi kuruluş kapsamına sahip olmalıdır.

## Karar

Süre ayarlanan kuruluş, etkin yönetim isteğini oturum ve kuruluş birleşiminde saklar. İlk istek için oturum açılış zamanı kullanılır. Güncelleme mevcut süreyi veritabanı saatiyle atomik olarak denetler. Süre dolduğunda kuruluş erişimi yeniden giriş ister.

## Sonuçlar

Başka bir kuruluşun etkinliği bu saati uzatmaz. Kuruluş dışındaki hesap erişimi aynı oturumla sürdürülebilir.
