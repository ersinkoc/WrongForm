# ADR 1281 — Paylaşılan kurulumun veri hacmini doğrula

Durum: Kabul edildi

## Bağlam

Çevrimiçi tablo geçişi ve tek formlu gelen kutusu provaları, 1.0 için belirtilen toplam kuruluş, yayın ve yanıt hacmini birlikte ölçmez.

## Karar

Geçici PostgreSQL veritabanına güncel çekirdek migration'ları uygulanır. Prova 1.000 kuruluş, 100.000 form sürümü ve 50 milyon sentetik yanıtı birlikte yükler. Bir milyon yanıtlı formda üretim gelen kutusu işleyicisi üzerinden filtreli ilk sayfa ve devam sayfası yirmişer kez ölçülür. İki P95 değeri 500 ms'nin altında olmalıdır. Rapor gerçek sayımları, ölçümleri, kullanılan disk hacmini ve PostgreSQL sürümünü içerir.

## Sonuçlar

İlk 500.000 yanıttaki disk büyümesinden bir tahmin çıkarılır. Yeterli alan bulunamazsa prova tahmini rapora yazar ve geçici veritabanını kaldırır. Küçük prova aynı yordamı denetler. Tam hedef için yalnızca tam hacimli koşu kabul edilir.
