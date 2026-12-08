# ADR 0921 — Kurulum arşivini geçici veritabanında doğrula

Durum: Kabul edildi

## Bağlam

Arşiv aktarım özeti, yedeğin kurulabilir olduğunu veya denetim zincirinin tutarlılığını tek başına göstermez.

## Karar

Prova komutu operatörün verdiği bakım bağlantısıyla rastgele isimli bir veritabanını temiz PostgreSQL şablonundan açar. Arşiv bütünlüğü doğrulanır ve bu hedefe tek işlemde yüklenir. Okunan kurulum sayaçları ve migration özetleri bildirimle karşılaştırılır. Kurulum denetim zinciri ve ayrıca her kuruluş zinciri doğrulanır.

## Sonuçlar

Bakım bağlantısı gerekli veritabanı oluşturma yetkisine ve arşiv sahipliği için gereken rollere sahip olur. İşlem sonunda yalnız komutun oluşturduğu geçici veritabanı kaldırılır. Sonuçta satır sayıları ve doğrulama durumu yer alır. Özel depolama baytlarının provası depolama sağlayıcısına aittir.
