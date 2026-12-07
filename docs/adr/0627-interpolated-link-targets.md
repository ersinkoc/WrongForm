# ADR 0627 — WFX içeren bağlantı hedeflerini doğrula
Durum: Kabul edildi

## Bağlam

Dinamik Markdown bağlantısı hedefinde boşluk veya parantez içeren WFX ifadesi bulunabilir. Başlangıçtaki tarama bu hedefi atlıyordu.

## Karar

Mevcut WFX ayrıştırıcısı ifadeyi bağlantı taramasından önce ayrı işler. Arama sırasında ifadeyi çakışmayan karakter gösterimine dönüştür. Kaynak ifade içeriğini ve hedefin kalan karakterlerini aynen karşılaştır.

## Sonuçlar

Dinamik URL’nin değişen yolu, parametreleri ve parçası yakalanır. WFX dışındaki metin ve bağlantı etiketi çevrilebilir.
