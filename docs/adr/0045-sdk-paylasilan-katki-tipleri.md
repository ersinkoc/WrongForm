# 0045 — SDK paylaşılan katkı tipleri

Durum: Kabul edildi

## Bağlam

Bir alan veya fonksiyon tanımı sunucu ve istemcide aynı engine ile çalışır. Kopyalanan ifade ve alan durumu tipleri zamanla ayrışabilir.

## Karar

SDK paylaşılan katkıların vld çıktı tiplerini korur. İfade, doğrulama ve alan durumu tipleri engine'in public girişinden tip olarak alınır. İstemci ve sunucu kayıt arayüzleri aynı tanımları kullanır.

## Sonuçlar

Alan varsayılanı ve değer şeması TypeScript'te denetlenir. Engine tipleri SDK JavaScript girişlerine eklenmez.
