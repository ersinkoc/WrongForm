# ADR 0285 — Form kütüphanesi çalışma alanı yerleşimi

Durum: Kabul edildi

## Bağlam

Masaüstünde mobil alan seçicisinin de görünmesi sonuç tablosunu ağacın altındaki dar grid sütununa itiyordu. Dar ekranda tarihi taşıyan ayrı sütun form adına az yer bırakıyordu.

## Karar

Masaüstü ağacı ve mobil seçici tek grid alanını paylaşır. Medya sorgusu kontrolün kapsayıcısını saklar. Dar ekranda düzenleme tarihi form adı altında görünür.

## Sonuçlar

Geniş tabloda durum, sürüm ve tarih geniş ana alanda kalır. Dar tabloda tarih ve form kimliği birlikte okunur. Tarayıcı denetimi iki görünümde kontrol görünürlüğünü ve tablo boyutunu ölçer.
