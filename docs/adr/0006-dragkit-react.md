# 0006 — React sürükle-bırak

Durum: Önerildi

## Bağlam

@oxog/dragkit 1.0.1 React adaptörü iç içe sıralama bağlamlarını, odaklanabilir tutamaçları ve `grid` stratejisini kaydediyor. Space tuşu varsayılan davranışı durduruyor, sürükleme olayı başlatılmıyor. Adaptör, eksen hesabında grid'i dikey sıralama gibi ele alıyor. Vanilla çekirdek klavye ve iç içe sıralama eklentileri sunuyor.

## Karar

Klavye eklentisinin React adaptörüne bağlanması, iç içe konteynerler arası taşıma ve iki eksenli grid sıralaması @oxog/dragkit'e eklenecek.

## Sonuçlar

Builder kabulü gerçek klavye ve pointer hareketleriyle Chromium'da yeniden ölçülecek.
