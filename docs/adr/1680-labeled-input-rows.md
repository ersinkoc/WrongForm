# ADR 1680: Tek soruda etiketli girdi satırları

Durum: Kabul edildi

## Bağlam

Tek başlık altında birden çok kısa metin veya sayı bugün `repeat` ile kurulur. Bu yol iç içe değer üretir ve satır sayısını yanıtlayana bırakır (issue #5). Satır başına koşul için motorun liste içindeki prop'larda ifade çalıştırması gerekir. Matris satırlarının koşulu (issue #14) aynı desteğe ihtiyaç duyar.

## Karar

- `core-fields/multiple-text` ve `core-fields/multiple-number` eklenir. Değer, satır anahtarından yanıta tek seviyeli kayıttır. Boş satır `null` taşır. Hiç yanıt yoksa alanın değeri `null` olur.
- Alan tanımının `expressions` haritası `rows.*.visible` biçimini kabul eder. Motor her öğe için ayrı hücre kurar. Sonuç `expressionProps` içinde `rows.0.visible` adıyla bulunur.
- `resolveValue(value, props, expressionProps)` saklanan yanıttan etkin yanıtı üretir. Gizli satır ifadelere, gönderime ve dışa aktarmaya girmez. Satır yeniden görünürse oturumdaki yanıtı geri gelir.
- `validatesEmpty(props)` doğruysa boş ve isteğe bağlı alan da doğrulanır. Zorunlu satır bu sayede gönderimi engeller.
- `x-wrongform-ui: input-rows` işaretli liste, düzenleyicide satır ekleme, sıralama, çeviri ve satır ayarlarıyla düzenlenir.
- Alan veya satır anahtarı tekrarlanan bir grupta da geçiyorsa yayın denetimi `core-fields.repeat_key_conflict` uyarısı verir.

## Sonuçlar

- Satır koşulu aynı alanın başka satırına bağlanamaz. Bu kullanım `expr.cycle` hatası verir.
- Dışa aktarmada her satır `row.<anahtar>` kolonudur. Satır etiketi değişince anahtar korunur.
- Yeni üç SDK üyesi isteğe bağlıdır, mevcut eklentiler değişmez.
