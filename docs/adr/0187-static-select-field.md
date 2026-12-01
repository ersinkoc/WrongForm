# 0187 — Açılır tek seçim alanı

Durum: Kabul edildi

## Bağlam

Statik seçenekler ve ortak ayar düzenleyicisi hazır. Uzun bir seçenek listesinin formda az yer kaplayan ve gerektiğinde aranabilen bir denetimi olmalıdır.

## Karar

- `core-fields/select` statik seçenek ve tek değer sözleşmesini radyo alanıyla paylaşır. Varsayılan denetim Radix Select kullanır. `searchable` açıkken aynı klavye ve odak gereksinimleriyle ortak Combobox kullanılır.
- Seçenek etiketleri form dilinde görünür. Arama etiketleri filtreler, seçim gönderilen kararlı değeri korur. Alan isteğe bağlıysa kullanıcı seçimini temizleyebilir.
- Alan seçenekleri, mevcut seçenek düzenleyicisi ve arama anahtarıyla kaydedilir. Dinamik seçenek kaynakları katalogdaki sonraki işte eklenir.

## Sonuçlar

Form sahibi aynı seçenek düzenlemesini hem görünür listede hem açılır denetimde kullanabilir.
