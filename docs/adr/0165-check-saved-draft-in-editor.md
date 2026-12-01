# 0165 — Düzenleyicide kayıtlı taslak denetimi

Durum: Kabul edildi

## Bağlam

Taslak denetimi yetkili API'den yapılabiliyor. Düzenleyici, denetim sonucunu ve ilgili alanı aynı ekranda gösterebilir.

## Karar

Tasarım tuvalindeki denetim düğmesi mevcut `POST /forms/:id/check` yolunu çağırır. İstek ortak taslak HTTP taşımasını, güncel tenant kapsamını ve oturumun CSRF doğrulamasını kullanır. İstemci ve sunucu yanıtı aynı vld şemasıyla doğrular.

Radix dialog hataları ve uyarıları gösterir. Sonuç kayıtlı revizyonla eşleştiğinde ve bekleyen yerel işlem olmadığında günceldir. Taslak değişirse yeni denetim istenir. Bir alanla ilişkili sonuç, alanın sayfasına gidip alanı seçer.

## Sonuçlar

İstek dialog kapanınca iptal edilir. Denetim okuma izniyle çalışır ve yeni taslak işlemi üretmez. Yayımlama ve versiyon işlemleri P2-T13 kapsamındadır.
