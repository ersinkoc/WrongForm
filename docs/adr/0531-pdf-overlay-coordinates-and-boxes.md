# ADR 0531 — PDF üzerinde kırpılmış düzlem ve karakter kutuları

Durum: Kabul edildi

## Bağlam

Formun görünür sayfasına girilen ölçüler döndürülmüş veya kırpılmış kaynaklarda da aynı fiziksel yere basılmalı. Kutucuklu alanlarda her karakter ayrı kutuya oturmalı.

## Karar

Kaynak sayfanın görünür çizimi yeni PDF'e sayfa grafiği olarak alınır. Kırpma, dönüş ve gerçek boyut korunur. Yerleşim ölçüleri PDF'in çizim koordinatlarına çevrilir. Kutucuk modu, metin içindeki Unicode kod noktalarını kutu aralığına göre ortalar ve yazı boyutunu kullanılabilir yüksekliğe ve genişliğe sığdırır.

## Sonuçlar

Kaynak sayfanın görünümü ve yerleşim fiziksel ölçüleri korunur. Kutu sayısı dışındaki karakterler kutu alanına basılmaz. Kaynağın belge düzeyindeki öğeleri yeni sayfalara taşınmaz.
