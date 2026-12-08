# ADR 0867 — Bölümleme öncesi salt okunur envanter

Durum: Kabul edildi

## Bağlam

Büyük tablolar bölünmeden önce zaman sütunları ve bölümlenmiş anahtarla çakışacak bütünlük kuralları bilinmelidir.

## Karar

Kurulum komutu, beş tabloyu PostgreSQL kataloğundan salt okunur işlemde inceleyecek. Var olan bölüm anahtarı, zaman sütunu, gelen FK ve tekil indeksler kaydedilecek. Bölüm zamanını kapsayan tekil indeksler ayrı bir alanla işaretlenecek.

## Sonuçlar

Bölümleme tasarımı gerçek şema üzerine kurulur. Envanter hiçbir tablo veya kısıtı değiştirmez.
