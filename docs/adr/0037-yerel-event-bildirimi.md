# 0037 — Yerel event bildirimi

Durum: Kabul edildi

## Bağlam

Bazı çekirdek dinleyicileri süreç içinde hızlı bir bildirim alabilir. Kalıcı teslim için outbox ve pg-boss kullanılır.

## Karar

Dağıtım commit edildikten sonra `@oxog/emitter` ile event kimliğini, türünü ve tenant'ını bildir. Noktalı event adları tam eşleşir. Dinleyici hataları dağıtım sonucunu değiştirmez.

## Sonuçlar

Rollback sırasında ve başka süreçlerde yerel bildirim oluşmaz. Dinleyici geçici durumu event kimliğinden güncelleyebilir.
