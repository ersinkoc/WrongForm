# ADR 1682: Matris satır ve sütunlarında görünme koşulu

Durum: Kabul edildi

## Bağlam

Matrisin satır ve sütunları sabitti. Başka bir yanıta göre gösterilmeleri gerekir (issue #14). Motor, ADR 1680 ile liste öğesindeki ifadeleri ve etkin yanıtı destekliyor.

## Karar

- `core-fields/matrix` satır ve sütunları isteğe bağlı `visible` ifadesi alır. İfadeler motorun hücre grafiğine girer. Döngü, tür ve başvuru denetimleri aynıdır.
- Gizli satırın ve sütunun yanıtı etkin değerden çıkar. İstemci ve sunucu aynı `resolveValue` işlevini kullanır. Bilinmeyen anahtar korunur ve doğrulamada reddedilir.
- Saklanan yanıt oturumda kalır. Koşul geri dönünce yanıt da geri gelir. Yanıt kaldırıldığında matris bunu `role="status"` ile duyurur.
- Zorunlu bir matrisin bütün satırları veya bütün sütunları koşulluysa yayın denetimi uyarır. Başka bir kural gizlenebilen satırı okuyorsa da uyarı verir.
- Baskı bağlamı `expressionProps` taşır. Boş yanıtlar yazdırılırken gizli satır atlanır.

## Sonuçlar

- Dışa aktarma kolonları yayından üretilir ve bütün yanıtlarda ortaktır. Koşullu satırın kolonu kalır, satırın gizli olduğu yanıtta hücre boştur.
- Koşulsuz matrisler değişmeden açılır. Alan sürümü 1 olarak kalır.
