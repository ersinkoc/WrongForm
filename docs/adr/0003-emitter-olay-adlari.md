# 0003 — İşlem içi olaylar

Durum: Kabul edildi

## Bağlam

@oxog/emitter 1.1.0, `*` ve iki nokta ayrımlı `submission:*` eşleştirmesini destekliyor. `emitAsync` dinleyicileri sırayla bekliyor. Önek eşleştirmesi `submission.created` için çalışmıyor.

## Karar

İşlem içi olaylar için @oxog/emitter ve WrongForm kataloğundaki nokta ayrımlı olay adları kullanılır. Kalıcı abonelikler outbox dağıtıcısı tarafından eşleştirilir.

## Sonuçlar

@oxog/emitter'a yapılandırılabilir ayraç ve tipli nokta ayrımlı wildcard desteği eklenecek.
