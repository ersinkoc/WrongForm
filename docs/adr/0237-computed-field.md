# 0237 — Hesaplanan alan

Durum: Kabul edildi

## Bağlam

Form kuran kişi diğer cevaplardan bir toplam, metin veya başka bir sonuç hesaplayıp formda gösterebilmelidir.

## Karar

- `core-fields/computed` değerini mevcut `logic.value` hücresinden alır ve cevap olarak saklar. İlk eklemede eklentinin varsayılan değer ifadesi kullanılır. Tasarımcı ifadeyi Mantık sekmesinden yazar ve alan başvurusu ekleyebilir.
- Görünüm metin, sayı, para veya gizli olabilir. Seçim, hesaplanan saklı değeri dönüştürmez. Sayı ve para uygun değeri form dilinde gösterir.
- SDK katkısı `defaultValueExpression` ile başlangıç ifadesini, `designOnly` ile form yerleşiminde kullanılan koşulu bildirir. Gizli görünüm tasarım kartını korur ve önizleme veya salt okunur yerleşimde satır veya tablo sütunu açmaz.
- Hesaplanan cevap, motor tarafından yazılır. Önizleme ve taslak denetimi normal WFX kapsamını kullanır.

## Sonuçlar

Formül diğer alanlara başvurabilir. Alan, formül ve görünüm düzenlemeleri taslağın var olan geri alma geçmişini kullanır.
