# ADR 0553 — Mevcut PDF üzerine şablonu sürümle

Durum: Kabul edildi

## Bağlam

Bir yerleşim kaydı kendi başına kullanılamaz. Aynı formun özel kaynak PDF'ine ve fiziksel sayfa ölçülerine bağlıdır.

## Karar

Mevcut belge şablonu uçları `overlay` türünü açıkça alır. İlk yayında form, kaynak kapsamı, temiz durum ve SHA-256 doğrulanır. Etkin sağlayıcı sayfa ölçüsü ve AcroForm bağlarını kaynakla karşılaştırır. Doğrulama yeni sürümde tekrarlanır. Oluşturma tekilleştirilir. Sürümler ve arşiv geçişleri ETag ile korunur.

## Sonuçlar

Şablon görünümü varsayılan olarak tasarlanmış türü listeler. Özel PDF kaynak baytları şablon yanıtlarında yer almaz. Her sürüm kendi kaynak kimliğini saklar.
