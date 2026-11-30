# 0012 — İfade kapsamları ve hücreler

Durum: Kabul edildi

## Bağlam

Analiz, tekrar satırlarını, liste fonksiyonlarının tembel argümanlarını ve hesaplanan form değerlerini birlikte çözmelidir. Uzak sonuçlar oturumdan gelir. Gezinme ve interpolasyon form hücresi değildir.

## Karar

En yakın repeat `$item`, bir üst repeat `$parent` olarak bağlanır. Liste fonksiyonları öğe kapsamını imzada bildirir. Alan referansları etkin durum hücreleriyle birlikte kaydedilir. Repeat sayısı ve alt alanların değerleri ayrı bağımlılıklar taşır. Yerinde değerlendirilen ifadeler analizde kendi kaynak yoluyla tutulur.

## Sonuçlar

İstemci ve sunucu aynı grafik, tip ve tanılamaları kullanır. Etkin eklenti kayıtları alan tipini, props şemasını ve eklentiye ait ifade özelliklerini sağlar.
