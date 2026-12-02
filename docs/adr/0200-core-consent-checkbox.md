# 0200 — Koşulları okuyarak onayla

Durum: Kabul edildi

## Bağlam

Bir form açık onayı ve ilgili koşulların bağlantısını aynı denetimde gösterebilir.

## Karar

- Zorunlu onay `true` değerini ister. Radix Checkbox seçimi boolean olarak saklar.
- Metin haritası varsayılan dilde düzenlenir. Diğer dil değerleri korunur. JSON Schema işareti ortak inspector denetimini seçer.
- HTTP ve HTTPS Markdown bağlantıları ayrı bağlantı olarak açılır. Diğer metinler React metni olarak gösterilir.

## Sonuçlar

Dolduran kişi koşulları açabilir, klavyeyle onay verebilir ve aynı form akışına dönebilir.
