# ADR 0523 — PDF tasarımcısının blok grupları

Durum: Kabul edildi

## Bağlam

Tasarımcı gövde, kenar bantları ve iç içe blokları aynı belge düzeninde yönetir. Standart bloklar elle JSON yazmadan eklenebilmelidir.

## Karar

Blok paleti şemadan geçerli başlangıç blokları üretir. Tasarımcı seçili blok grubunun sırasını mevcut `@oxog/dragkit` ile değiştirir. Klavye taşıma düğmeleri de aynı işlem yolunu kullanır. Koşul ve tekrar tek alt grup, sütunlar ayrı alt gruplar olarak açılır. Grup yolu şablonun kaydedilen yapısını değiştirmez.

## Sonuçlar

Kullanıcı blokları sıralayabilir ve alt gruplara girebilir. Düzenleme sırasında bağlantılar ve eklenti props değerleri korunur.
