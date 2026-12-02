# 0210 — Tarih aralığını tek takvimde seç

Durum: Kabul edildi

## Bağlam

İzin ve planlama formları başlangıç ile bitişi birlikte almalıdır. Saat dilimi ve yaz saati geçişi takvim günü hesabını değiştirmemelidir.

## Karar

- Radix popover mevcut klavyeli takvimi kullanır. İlk seçim başlangıç adayını ve bitiş yönlendirmesini gösterir. İkinci seçim sıralanmış aralığı tek değer olarak kaydeder. Escape yarım seçimi iptal eder.
- Değer `{ start, end }` içindeki UTC takvim tarihleriyle ifade edilir. Gün farkı aynı gün için sıfırdır. İsteğe bağlı alt ve üst sınırlar dahildir.
- Önizleme seçilen günleri gösterir. Tamamlanmış aralık sıfırlanabilir. Dışa aktarım hücresi iki ISO tarihini birlikte gösterir.

## Sonuçlar

Aralık klavye ve işaretçiyle tek bir denetimde seçilir. Form motoru ve alan şeması sunucuda aynı tarih ve sınırları kullanır.
