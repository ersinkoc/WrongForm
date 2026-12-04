# ADR 0479 — Chromium PDF zaman metaverisi

Durum: Kabul edildi

## Bağlam

Ayrı Chromium bağlamlarında aynı girdiden üretilen örnek PDF'ler, oluşturma ve değiştirme tarihi yüzünden farklı SHA-256 sonucu verdi.

## Karar

Chromium'un yeni ürettiği PDF, renderer içinde izinli `pdf-lib` ile açılır. Oluşturma ve değiştirme tarihi işin taşıdığı UTC kaynak anına ayarlanır. Tarih içermeyen isteklerde iki alan `2000-01-01T00:00:00Z` olur. Belge işçisi kaynak yanıtın oluşturulma anını iletir.

Bu işlem yalnız `/pdf` çıktısına uygulanır. Son işlem sırasında renderer'ın iş süresi ve çıktı boyutu sınırı korunur.

## Sonuçlar

Aynı Chromium ve yazı tipi dağıtımında aynı girdi, çalışma zamanı tarihinden bağımsız olarak karşılaştırılabilir. İmza ve PDF/A işlemleri bu çıktıdan sonra yürütülebilir.
