# ADR 0696 — Yanıt sorusuna uygun toplama örneklerini seç

Durum: Kabul edildi

## Bağlam

Kırılım ve boş alan örnekleri sentetik karşılaştırmaları düzeltti. Aynı örnekler tek bir toplam isteyen sorularda ölçü doğruyken dönem sonucunu bozdu.

## Karar

Plan istemi, soru kırılım veya boş alan ifadesi içerdiğinde ya da yayındaki bir durum değeri açıkça anıldığında ayrıntılı örnekleri kullanır. Diğer sorular kısa ölçü istemini kullanır. İki istem de aynı model ve sorgu sözleşmesine bağlıdır.

## Sonuçlar

İstem seçimi yalnız model bağlamını etkiler. Katalog, yetki ve sorgu doğrulaması aynı kalır. İki istemin sürümü referans koşusunda saklanır.
