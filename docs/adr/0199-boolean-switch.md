# 0199 — Aç veya kapat yanıtı için anahtar

Durum: Kabul edildi

## Bağlam

Bir sorunun açık ve kapalı yanıtı boolean olarak saklanabilir. Zorunlu soruda kapalı yanıtı tek eylemle belirtmek gerekir.

## Karar

- Radix Switch `true` ve `false` değerlerini yazar. `null` yanıtsız kabul edilir. Zorunlu ve yanıtsız anahtar kapalı yanıt için doğrudan eylem sunar.
- `onLabel` ve `offLabel` ayarlanan yanıtın yanında görünür ve erişilebilir açıklamaya eklenir.

## Sonuçlar

Anahtar ve form kuralları aynı boolean değerini kullanır.
