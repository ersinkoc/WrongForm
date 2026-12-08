# ADR 0902 — Hazır betiği WFX fonksiyonuna dönüştür

Durum: Kabul edildi

## Bağlam

WFX fonksiyonları eşzamanlı değer döndürür. Kuruluş betikleri bunu konuk durumu paylaşmadan sağlamalıdır.

## Karar

Bağdaştırıcı açıkça verilen kuruluş kaynaklarını tenant ad uzayında WFX fonksiyonlarına dönüştürür. Argümanlar JSON dizisiyle, dil denetimli bağlamla geçer. Konuk çalışma aralıkları motor bütçesini tüketir. Hatalar genel tanıyla sonuçlanır.

## Sonuçlar

Aynı işlev Node ve Chromium'da normal ifade çağrısı olarak çalışır. Motor QuickJS'e bağımlı olmaz.
