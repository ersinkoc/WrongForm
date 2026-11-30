# 0027 — Postgres rolleri ve adaptörü

Durum: Kabul edildi

## Bağlam

Faz 1, postgres.js ve Drizzle gerektirir. Saf kernel bu dış çalışma zamanı bağımlılıklarını taşıyamaz. PostgreSQL referans kısıtları RLS filtresinden bağımsız çalışır.

## Karar

Sürücü ve Drizzle `packages/postgres` adaptörüne, SQL migration'ı ve bağlantı arayüzleri kernel'e konur. Başlangıç migration'ı sabit uygulama ve platform rollerini hazırlar. Tenant bağları bileşik FK ile kontrol edilir. Boş tenant ayarı, platform audit sıra anahtarı dahil tüm tenant kapsamını kapatır.

## Sonuçlar

Kernel saf kalır. Tenant tabloları iki gerçek tenant ile doğrulanır. Platform sırları ve audit sıraları, NULL tenant değerinde de tekildir. Audit tablosunun append-only kuralı UPDATE, DELETE ve TRUNCATE için geçerlidir.
