# ADR 0546 — PDF önizlemesini yerleşimle aynı fiziksel boyuta getir

Durum: Kabul edildi

## Bağlam

Raster prova, kırpılmış ve döndürülmüş kaynakta yerleşimle aynı fiziksel koordinatları kullanmalı. Kaynak UserUnit değeri görüntünün hedef piksel boyutunu değiştirebilir.

## Karar

Eklenti tek kaynak sayfanın görünür çizimini mevcut yerleşim geometrisiyle yeni birim ölçekli PDF sayfasına aktarır. Kaynağın mevcut AcroForm görünümleri aktarım öncesinde sayfaya işlenir. Aynı kayıt yalnız istenen sayfayı ve iptal sinyalini alır. 120 DPI raster, yeni sayfadan üretilir.

## Sonuçlar

Özel dosya baytları ve aktif form değişmez. Yönetim önizlemesinin piksel ölçeği yerleşim editörünün puan ölçeğiyle tutarlıdır.
