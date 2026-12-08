# ADR 0916 — Yedek arşivi ve nesne bildirimi için aynı anlık görüntü

Durum: Kabul edildi

## Bağlam

Veritabanı yazılmaya devam ederken dump, kayıt sayıları ve depolama nesne listesi aynı durumu göstermelidir.

## Karar

Oluşturma komutu, salt okunur tekrarlanabilir PostgreSQL işleminin anlık görüntüsünü `pg_dump` ile paylaşır. Yeni özel dizinde `database.dump` ve akışlı `manifest.jsonl` yazar. Başlık çekirdek ve PostgreSQL sürümlerini, migration özetlerini, kayıt sayılarını ve arşiv SHA-256 değerini içerir. Sonraki satırlar silinmemiş depolama kayıtlarının kimliği, nesne anahtarı, durum, boyut ve özetini taşır. Dosya içeriğinin kopyası depolama sağlayıcısının yedeğine aittir.

## Sonuçlar

İşlem tamamlanmadığında kendi oluşturduğu çıktı kaldırılır. Arşiv özel PostgreSQL formatındadır ve hedef dizinin açılması için aynı ana sürüm veya uyumlu `pg_dump` gerekir. [PostgreSQL pg_dump](https://www.postgresql.org/docs/current/app-pgdump.html)
