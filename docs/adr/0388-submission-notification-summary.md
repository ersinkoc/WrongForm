# ADR 0388 — Yanıtın bildirim teslim özeti

Durum: Kabul edildi

## Bağlam

Yanıtı inceleyen ekip, gönderimin kaydedilmesinden bağımsız olarak alındı ve ekip e-postalarının teslim durumunu görmek ister.

## Karar

Yanıtın çalışma alanında `submissions:read` izni olan kullanıcı için ayrı bildirim özeti ucu açılır. Özet alındı e-postasının durumunu ve ekip e-postalarının durum başına sayısını döndürür. Adres ve içerik bu sözleşmenin dışında kalır.

Özet, mevcut outbox istek ve sonuç kayıtlarını kuyruk teslimiyle eşleştirir. Başarılı ve atlanan teslimler ayrılır. Önceki sürümde sonucu ayrı kaydedilmeden biten bir teslim tamamlanmış olarak gösterilir.

## Sonuçlar

Yanıt çekmecesinden bildirim özeti açılır ve elle yenilenir. İndeks, okuma sırasında yalnız etkin tenantın ilgili yanıt olaylarını kapsar.
