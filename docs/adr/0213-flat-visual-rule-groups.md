# 0213 — Görsel kurallarda tümü veya herhangi biri

Durum: Kabul edildi

## Bağlam

Bir alanın görünürlüğü, zorunluluğu veya kullanılabilirliği birkaç cevaba birden bağlı olabilir. Editör koşulları tek tek yazım bilmeden düzenleyebilmelidir.

## Karar

- Mevcut görsel karşılaştırmalar bir grupta sıralanabilir. Grup için tüm koşulların veya herhangi bir koşulun eşleşmesi seçilir.
- Düz grup tek bağlaçla soldan birleşen WFX zincirine çevrilir. Koşul sırası korunur. Görsel alt kümeye uymayan ve karma bağlaç içeren ifadeler WFX sekmesinde açılır.
- Koşul ekleme ve kaldırma yerelde yapılır. Eklenen satır ilk alana odaklanır. Uygulama aşamasında motor tüm ifadeyi denetler ve kural tek taslak işlemiyle kaydolur.

## Sonuçlar

Tek koşullar mevcut arayüz ve ifade biçimini kullanır. İç içe gruplar ve tersleme sonraki görsel aşamaya aittir.
