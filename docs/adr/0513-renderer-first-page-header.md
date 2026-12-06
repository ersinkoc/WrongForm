# ADR 0513 — Birinci sayfaya özgü PDF üstbilgisi

Durum: Kabul edildi

## Bağlam

Chromium bir baskı çağrısında tüm sayfalara aynı üstbilgiyi yerleştirir. Tasarlanmış antetli belgeler ilk sayfa için ayrı bir üstbilgi kullanabilir.

## Karar

Mevcut kapalı PDF taşıması isteğe bağlı `firstPageHeaderHtml` alanı kabul eder. Renderer aynı sayfa ve kenar ayarlarıyla olağan PDF'yi ve özel üstbilgili birinci sayfayı basar. Chromium seçili bir fiziksel sayfayı basarken belgenin özgün sayfa toplamını hesaplar. Birinci sayfaya, olağan PDF'nin ikinci ve sonraki sayfaları özgün sırayla eklenir. İşin mevcut süre ve çıktı sınırları uygulanır.

## Sonuçlar

Sayaçlar, kesmeler, belge geometrisi ve altbilgi korunur. Aynı üstbilgi için tek baskı çağrısı yeterlidir. Birinci üstbilginin boş dizgesi boş bir antet anlamına gelir.
