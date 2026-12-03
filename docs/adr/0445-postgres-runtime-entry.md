# ADR 0445 — PostgreSQL çalışma zamanı giriş noktası

Durum: Kabul edildi

## Bağlam

500.000 yanıtın gerçek PostgreSQL'den XLSX'e aktarılması, akış sırasında sınırlı bellek kullanır. Üretim işlemi, PostgreSQL uyarlayıcısı açılırken Drizzle tablo tanımlarını da belleğe alıyordu. Paketlenmiş Node işleminde ölçülen tepe bellek 247 MiB oldu.

## Karar

Sunucu komutları PostgreSQL sürücüsünü, pg-boss kuyruğunu ve dinleyicilerini `@wrongform/postgres/runtime` yolundan alır. Bu giriş çalışma zamanı için gerekli SQL bağlantılarını sağlar. Drizzle tablosu ve mevcut genel giriş noktası migration ve test çağıranları için erişilebilir kalır.

## Sonuçlar

Çalışma zamanı SQL sorgularını, göçleri ve kuyruk davranışını aynı API üzerinden yürütür. 500.000 satırlık ölçüm, paketlenmiş çalışma zamanı girişinden PostgreSQL'e bağlanarak yapılır.
