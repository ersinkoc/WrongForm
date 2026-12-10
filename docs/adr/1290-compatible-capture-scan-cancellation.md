# ADR 1290 — İmza ve çizimde Safari 16 tarama beklemesi

Durum: Kabul edildi

## Bağlam

iOS Safari 16 desteklenen tarayıcı tabanıdır. Bekleyen imza veya çizim taraması, kullanıcı iptalini ve zaman aşımını birleştirmek için Safari 17.4 ile gelen `AbortSignal.any()` çağrısına dayanıyordu.

## Karar

Tarama beklemesi kullanıcı iptalini ve 45 saniyelik süre dolumunu aynı `AbortController` üzerinden iletir. İlk iptal nedeni korunur. Tarama sonucu, iletişim hatası veya iptal sonrasında dinleyiciler kaldırılır.

## Sonuçlar

Bekleyen taramaya aynı yetkili kaynak üzerinden devam edilir. Tarama bitmeden başvuruya yeni dosya referansı eklenmez.
