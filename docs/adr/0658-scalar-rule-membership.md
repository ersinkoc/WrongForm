# ADR 0658 — Sabit seçenek üyeliğini görsel kurala aç

Durum: Kabul edildi

## Bağlam

Yazıcı veya model, tek bir alanın birkaç sabit değerden birine uyup uymadığını WFX `in` ile ifade edebilir. Geçerli ifade önceki açıklayıcıda karşılık bulmayınca öneri reddediliyordu.

## Karar

Bir alan başvurusu ve birden on ikiye kadar metin, sayı veya boolean sabitinden oluşan liste açıklanır. Görsel düzenleyici `in` için `or` eşitlikleri, `not in` için `and` eşitsizlikleri gösterir. İlk kabul özgün ifadeyi korur.

## Sonuçlar

Liste üyeliği ortak WFX eşitliğini kullandığı için tekli, negatif ve boş alan değerlerinde görsel gösterimin davranışı aynıdır. Dinamik listeler mevcut ifade kipini korur.
