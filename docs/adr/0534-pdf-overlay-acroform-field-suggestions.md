# ADR 0534 — AcroForm alanlarını keşfet ve eşleme öner

Durum: Kabul edildi

## Bağlam

Yüklenen PDF'in alan adları çoğu zaman formun veri anahtarlarıyla birebir eşleşmez. Öneriler kullanıcıya yardımcı olmalı ve kayıtlı eşlemeyi kendiliğinden değiştirmemeli.

## Karar

Eklenti AcroForm'un tam alan adını, türünü, salt okunur durumunu ve seçim seçeneklerini okur. Öneride önce normalleştirilmiş kesin veri anahtarı ve etiket aranır. Uygun kesin eşleşme bulunmadığında `@oxog/strkit` Levenshtein mesafesi kullanılır. Eşit adaylar öneri üretmez.

## Sonuçlar

Kullanıcı öneriyi görüp eşlemeyi onaylayabilir. XFA ve desteklenmeyen alanlar otomatik eşleme almaz.
