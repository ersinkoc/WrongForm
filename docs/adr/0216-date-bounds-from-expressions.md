# 0216 — Tarih sınırlarını WFX ile değerlendir

Durum: Kabul edildi

## Bağlam

Bitiş tarihi, randevu veya teslim gibi alanlar önceki bir tarihe ya da formun mevcut gününe göre sınırlandırılabilmelidir.

## Karar

- `core-fields/date` içindeki `min` ve `max` tarih döndüren isteğe bağlı WFX ifadeleridir. Null veya geçerli takvim tarihi üretmeyen sonuç sınır koymaz.
- Takvim iki ucu dahil tutar ve aralık dışındaki günleri seçime kapatır. Uygulanabilir aralık tersine döndüğünde hiçbir gün seçilemez. Eski cevap görünür kalır ve geçerli sınırlarla yeniden denetlenir.
- Motor, bildirilen alan ifadelerinin sonuçlarını alan örneği bazında doğrulama bağlamında ve görünüm durumunda verir. Form düzenleyicisi yanlış sözdizimi veya tip içeren değişikliği kaydetmeden bildirir.

## Sonuçlar

İstemci ve sunucunun sınırları aynı hücrelerden gelir. Sınırı olmayan tarih alanı mevcut davranışıyla çalışır.
