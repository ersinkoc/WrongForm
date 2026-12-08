# ADR 0948 — Doğrulanan webhook bölümlerini etkinleştirme

Durum: Kabul edildi

## Bağlam

Gölge teslimatlar ve yeni kimlik başvuruları doğrulanmıştır. Geçiş, uyumlu webhook planlayıcı bütün işçilerde çalışırken yapılır.

## Karar

Kısa işlemde eski yabancı anahtarlar kaldırılır ve aylık kopya etkinleştirilir. Kimlik sabit kalır. Deyim düzeyindeki tetikleyici, bir teslimat ay değiştirdiğinde kimliği aynı kayıtta günceller. Önceki özel kopya yeni durumları ve kaldırmaları aynı işlemde alır.

## Sonuçlar

Denemeler ve yeniden teslimatlar aynı kuruluş içindeki kimlik diziniyle korunur. Uygulama yalnız etkin tabloya ulaşır. Geçiş tekrar çalıştırılabilir.
