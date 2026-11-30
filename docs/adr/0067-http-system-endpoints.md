# 0067 — HTTP adaptörü ve sistem uçları

Durum: Kabul edildi

## Bağlam

Sunucu kabuğunda HTTP uygulaması, süreç başlatma ve canlı bağlantıların birleştirilmesi ayrı adımlardır. HTTP uçları ağ dinleyicisi açılmadan doğrulanabilir.

## Karar

Hono adaptörü rota şablonlarını, çağrıları ve hata eşlemesini üstlenir. Rota tanımındaki vld şemaları OpenAPI 3.1.2 belgesini üretir. Sağlık uçları açıkça verilen Postgres, migration ve kritik eklenti kontrollerini `@oxog/health` ile yürütür.

## Sonuçlar

Çalışan HTTP rotası ile belgelenen rota aynı kaynaktan gelir. Canlılık ve hazır olma farklı durumları temsil eder. Tam süreç başlatma P1-T16 bağımlılıklarına bağlıdır.
