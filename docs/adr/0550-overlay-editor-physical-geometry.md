# ADR 0550 — Yerleşim etkileşimlerinde fiziksel PDF geometrisi

Durum: Kabul edildi

## Bağlam

Bir yerleşim, kaynak sayfanın farklı ekran boyutlarında gösterilmesinde aynı fiziksel alanı belirtmeli.

## Karar

İşaretçi, gösterilen sayfa sınırından PDF'in sol alt kökenli fiziksel puanlarına çevrilir. Çizim, taşıma, yeniden boyutlandırma ve klavye aynı 1 mm adımı kullanır. Sayfa sınırı son adımdan önce gelirse sınır kullanılır. Taşıma boyutları sabit tutar. Yeniden boyutlandırma sol üst köşeyi sabit tutar.

## Sonuçlar

Aynı oransal konum ekran ölçeğinden bağımsızdır. Alanı olmayan bir çizim kaydedilmez. Konum ve boyutlar baskı motoruna puan olarak iletilir.
