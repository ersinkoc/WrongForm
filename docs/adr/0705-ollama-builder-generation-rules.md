# ADR 0705 — Yerel üretim önerisinde WFX ve sütun biçimini göster

Durum: Kabul edildi

## Bağlam

Koşullu yeni alanlarda yerel model JavaScript operatörleri, olmayan bir başvuru veya JSON nesnesi önerdi. Bunlar taslak kuralı olarak uygulanamadı.

## Karar

Yeni bir alan üretilirken, koşullar doğrudan kök veri anahtarlarını kullanan WFX metni olarak örneklenir. Sütun genişliği alanın 12 birimlik `layout.span` değerinde belirtilir.

## Sonuçlar

Sunucudaki alan, kapsam ve WFX doğrulaması ile kullanıcı incelemesi korunur.
