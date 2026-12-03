# ADR 0398 — Yayındaki formun tema CSS'i

Durum: Kabul edildi

## Bağlam

Formun tema kaydı palet ve yerleşimle birlikte özel CSS taşıyabilir. Doldurma belgesi sıkı içerik güvenlik politikası ile açılır.

## Karar

Sunucu, etkin formun tenant kapsamındaki tema kaydının `custom_css` alanını doğrular. Geçerli sonuç bootstrap'a eklenir. Eklenti sunum değişikliklerinde CSS alanı sunucunun doğruladığı aynı değerle sınırlandırılır. Geçersiz, boş veya teması olmayan kayıtta özel stil uygulanmaz.

Runtime nonce değerini taşıyan bir stil öğesi oluşturur. Tema stil kuralları `.wf-form` kapsayıcısını hedefler. Tema değiştiğinde önceki stil öğesi kaldırılır.

## Sonuçlar

Palet, yerleşim ve CSS bir sonraki form açılışında görünür. Belge başlığı ve çevredeki arayüz form CSS alanının dışında kalır.
