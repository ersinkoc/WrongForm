# ADR 0508 — Baskı şablonu seçimi ve alan durumları

Durum: Kabul edildi

## Bağlam

Editör belge şablonunu seçebilmeli ve sayfa kırımı, hariç tutma veya baskı etiketi özel olan öğeleri görebilmelidir.

## Karar

Form okuma yetkisine bağlı sayfalı uç, aynı kuruluşun ilgili forma atanmış veya ortak otomatik şablonlarının adı ve kimliğini döndürür. Varsayılana dönüş mevcut taslak işlemiyle `print.defaultTemplateId` yolunu kaldırır. Tasarlanmış ve overlay şablonları kendi üretim desteğiyle açılır.

Baskı sekmesi açıkça ayarlanmış alan bayraklarını form sırasıyla gösterir. Her öğe Tasarım görünümünde ilgili düğümü seçer.

## Sonuçlar

Baskı ayarı herkese açık formu yayınlanana dek etkilemez. Editör ayarı geri alabilir.
