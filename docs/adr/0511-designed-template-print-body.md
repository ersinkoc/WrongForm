# ADR 0511 — Tasarlanmış PDF gövdesinin biçimlendirilmesi

Durum: Kabul edildi

## Bağlam

Tasarlanmış şablon, otomatik çıktının izin verilen alanlarını ve WFX hesaplamalarını yazıcının okuyacağı HTML'e dönüştürür.

## Karar

Blok dizgileri düz metin olarak kaçırılır. Alanlar yalnız çağıranın sağladığı, biçimlenmiş basılabilir alan çözümleyicisine gider. Tablo satırı repeat kapsamını, toplam ifadeleri tablo bloğunun kapsamını kullanır. Chromium'da gerçek tablo başlığı ve yazdırma sayfa kesmeleri kullanılır. Sağdan sola yön, kâğıt ve kenar boşluğu taşıma sözleşmesine aktarılır.

## Sonuçlar

Baskı şablonunun gövde düzeni aynı PDF taşımasıyla denenebilir. Medya, ad alanlı eklenti elemanları ve sayfa bantları ayrıca bağlanır.
