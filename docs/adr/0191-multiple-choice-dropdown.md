# 0191 — Çoklu seçim için açılır liste

Durum: Kabul edildi

## Bağlam

Uzun seçenek listesi formda fazla yer kaplayabilir. Çoklu değeri kısa bir denetim üzerinden düzenlemek gerekir.

## Karar

- `core-fields/multiselect` görünür onay listesiyle aynı statik seçenek ve sayı sınırı sözleşmesini kullanır.
- Radix menüsünde seçenekler klavyeyle işaretlenir ve liste açık kalır. Üst sınır doluyken seçili değerler kaldırılabilir.
- Kapalı denetim seçili etiketleri özetler. Menü kapanınca odak geri döner ve alan doğrulanır.

## Sonuçlar

Aynı çoklu değer sözleşmesi farklı form yerleşimlerinde kullanılabilir.
