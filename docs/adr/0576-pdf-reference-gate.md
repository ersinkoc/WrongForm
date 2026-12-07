# ADR 0576 — PDF görsel referans kapısını tamamla

Durum: Kabul edildi

## Bağlam

HTML baskı referanslarına ek olarak PDF üzerine yerleşim ve sağdan sola otomatik baskı, paketli görüntüleyicinin gerçek çıktısıyla karşılaştırılmalı. Var olan referanslar yalnız bir insanın incelediği adayla değiştirilebilir.

## Karar

Test konteynerindeki aynı PNG karşılaştırıcı, HTML çıktısından veya yerleşim sağlayıcısının ürettiği PDF’den gelen sayfaları 120 DPI’da denetler. Otomatik RTL ve yerleşim sayfası için başlangıç referansları eklenir. Testler üretilen örnekleri `test-results/pdf-visual` altında saklar.

İnsan, eski ve yeni sayfayı inceleyip yeni PNG’nin SHA-256 özetini onayladığında `pnpm visual:update --artifact <üretilen-png> --baseline <referans-png> --approved-sha256 <özet>` çalıştırılır. Araç yalnız görsel test dizinindeki aday ile sürümlenen görsel referans dizinlerindeki var olan tek PNG’yi eşleştirir.

## Sonuçlar

Her sayfa aynı %0,1 eşiğiyle sınanır. Başlangıç referansları incelemeye eklenir. Normal test çalıştırması mevcut referans dosyalarına yazmaz.
