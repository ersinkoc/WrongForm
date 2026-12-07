# ADR 0699 — Modelin düz metnini etkin form diline uygula

Durum: Kabul edildi

## Bağlam

Model, yeniden adlandırma isteğinde bütün etiket alanına düz metin verdi. Etiket alanı dil anahtarlarıyla tutulduğu için işlem uygulanamadı.

## Karar

Model bir yerelleştirilebilir alanın bütününe düz metin önerirse işlem etkin form dilinin alt alanına yönelir. İstek dili formda etkin değilse varsayılan dil kullanılır. Yeni bir metin varsayılan dil dışında eklenirse aynı değer önce varsayılan dili de doldurur. Açıkça verilmiş dil haritaları ve dil yolları olduğu gibi doğrulanır.

## Sonuçlar

Diğer çeviriler saklanır. Dönüştürülen işlem, normal taslak denetimi ve kullanıcı incelemesinden geçer.
