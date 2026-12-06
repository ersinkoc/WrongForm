# ADR 0538 — AcroForm eşlemelerini doldur ve düzleştir

Durum: Kabul edildi

## Bağlam

PDF yazarı alan eşlemesini onayladıktan sonra metin, işaret ve seçimler fiziksel belgeye basılmalı.

## Karar

Eşlemeler önce alan adı, salt okunur durum, alan türü, seçim değeri ve yazı tipi kapsamıyla doğrulanır. Metin ve seçenek görünümü belgede gömülen yazı tipiyle yenilenir. Eşlenmiş boş değer alanı temizler. Doldurulan AcroForm, görünümü koruyarak sayfa çizimine düzleştirilir.

## Sonuçlar

Çıktıda doldurulan değer metin olarak okunabilir. Kaynak baytlar korunur. Ölçü yerleşimlerini uygulayan işçi aynı düzleştirilmiş sayfa çizimini kullanır.
