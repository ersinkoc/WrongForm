# ADR 1673 — Baskı görünürlüğünü koşula bağla

Durum: Kabul edildi

## Bağlam

`print.hidden` yalnız sabit bir değer alıyordu. Ekranda görünen bir alanı yanıta göre belgeden çıkarmak mümkün değildi. `logic.visible` ise ekranı ve belgeyi birlikte etkiler (issue #15).

## Karar

- `print.hidden`, `required` ve `readonly` gibi boolean veya WFX ifadesi alır. Mevcut boolean değerler aynen geçerlidir.
- Motor ifadeyi `<node>.printHidden` hücresinde satır kapsamıyla değerlendirir. Sonuç form görünürlüğünü, zorunluluğu ve kaydedilen değeri etkilemez. Yayın denetimi ifadenin sözdizimini, tipini ve döngülerini denetler.
- İfade formdaki cevaplara ek olarak `$submission` bilgilerini okur. Belge üretilirken kayıtlı yanıt ve yanıtın o andaki durumu kullanılır.
- Otomatik yerleşim, tasarlanmış şablon ve PDF üst katmanı aynı içerik seçiminden beslenir. Koşul bu seçimde bir kez uygulanır.
- Boş sonuç `required` kuralındaki gibi yanlış sayılır ve alan basılır. İfade çalışırken hata verirse belge `validation.print_condition` hatasıyla üretilmez.

## Sonuçlar

- Gizlenen alan tasarlanmış şablondaki ifadelerde de boş görünür. Başka bir alanın etiketine yazılan yer tutucu, sabit gizlemede olduğu gibi bu kuraldan etkilenmez.
- Belge doğrulama sayfası cevap değeri göstermez, bu yüzden değişmez.
- Üretilmiş belgeler değişmez. Durum değişince belgenin yeniden üretilmesi gerekir.
- Önizlemede `$submission` bulunmaz. Duruma bağlı koşul, belge önizlemesinde denenir.
