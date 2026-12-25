# ADR 1683: Seçeneğe bağlı yorum alan seçim alanları

Durum: Kabul edildi

## Bağlam

Anketlerde işaretlenen her seçenek için kısa bir açıklama istenir (issue #4). `radio` ve `checkboxes` yalnız seçimi saklar. Bu tiplerin değerini nesneye çevirmek mevcut kuralları, sorguları ve dışa aktarmaları bozar.

## Karar

- `core-fields/radio-comment` ve `core-fields/checkboxes-comment` eklenir. Değer `{ selected, comments }` biçimindedir. `comments`, seçenek değerinden metne kayıttır. `radio` ve `checkboxes` değişmez.
- Seçenekler sabit `choices` listesidir. `comment` (`none`, `optional`, `required`) alanda ayarlanır, seçenekte değiştirilebilir. `commentLabel` seçeneğe özel etikettir. Motor `options` özelliğini tek değerli seçim olarak yorumladığı için bu ad kullanılmaz.
- Boş yorum, seçili olmayan seçeneğin yorumu ve `none` olan seçeneğin yorumu normalleştirmede atılır. Bilinmeyen seçenek korunur ve doğrulamada reddedilir. Zorunlu yorumu sunucu da denetler.
- Seçim ana dışa aktarma kolonudur. Yorum alabilen her seçeneğin ayrı kolonu vardır. Baskıda yorum seçeneğin yanında yer alır.
- Alan tipi isteğe bağlı `selection(props)` ile seçimin değer içindeki yerini ve seçeneklerini bildirir. Yanıt dağılımı analizi bunu okur, yorum metnini okumaz.

## Sonuçlar

- `sensitive` alanın tamamına uygulanır. Yorumu seçimden ayrı hassas yapmak alan içi şifreleme gerektirir ve kapsam dışıdır.
- Veri kümesi kaynaklı seçenekler ve görsel kural düzenleyicisi desteklenmez. WFX ifadesi `alan.selected` ve `alan.comments["seçenek"]` okur.
