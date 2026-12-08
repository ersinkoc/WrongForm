# ADR 0753 — Görev hatırlatmalarını zamanla

Durum: Kabul edildi

## Bağlam

Bir görev için son zamandan önce birden çok hatırlatma gerekebilir. İşçi durduğunda zamanlama korunmalıdır.

## Karar

Her hatırlatma son zamandan yapılandırılmış süre çıkarılarak hesaplanır ve görevin ilk kaydında outbox'a yazılır. İşçi yalnız açık, aynı token'a bağlı ve son zamanı gelmemiş görevi hatırlatır. Hatırlatma anı göreve yazılır ve kapsamlı olay çıkar. Eski ya da yinelenen anlar tekrar işlenmez.

## Sonuçlar

Görev kutusu son geçerli hatırlatmayı gösterir. Dış bildirim teslimi kendi kanal ve tercih kurallarını kullanır.
