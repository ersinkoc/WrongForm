# ADR 0666 — 40 doldurulmuş belgeyle alan çıkarımını ölç

Durum: Kabul edildi

## Bağlam

Boş form dijitalleştirmesi alan bulmayı ölçer. Yanıt belgesi çıkarımında ölçülen şey, doldurulmuş belgeden hedef değerleri doğru okumaktır.

## Karar

Beş iş belgesi şablonunun doldurulmuş sekiz örneği üretilir. PDF ve tarama, Türkçe ve İngilizce örnekler eşit dağılır. Her belge metin, sayı ve boolean hedefi taşır. Değerler kayıtlı hedef şemasıyla ayrıştırılır ve beklenen değere göre sayılır.

## Sonuçlar

Eksik veya hatalı değer, alan doğruluğunu azaltır. Kayıtlı sonuçlar ve gerçek yerel model raporları ayrı ölçülür. Raporlara ham belge metni eklenmez.
