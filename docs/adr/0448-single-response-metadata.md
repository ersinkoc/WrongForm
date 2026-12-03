# ADR 0448 — Tekil yanıt ayarlarının güncellenmesi

Durum: Kabul edildi

## Bağlam

Yanıt ayrıntısında durum, atanan kişi ve etiketler doğrudan düzenlenebilmelidir. Aynı satır toplu işlemler tarafından da değiştirilebilir.

## Karar

Yanıt ayrıntısı `ETag` döndürür. Revizyon, yanıtın kimliğine ve [ADR 0451](0451-response-revision-counter.md) ile tanımlanan sayaca bağlanır. `PATCH /api/v1/submissions/:id` tekil metadata güncellemesinde `If-Match` ister. Sunucu kuruluş ve çalışma alanında düzenleme iznini doğrular, yanıtı kilitler, sonra revizyonu karşılaştırır.

Durum ve atanan kişi toplu işlemle aynı uygunluk kurallarına tabidir. `tags` en çok 32 benzersiz etiketin tamamını taşır. Değişen metadata tek güncellemede yazılır. Durum, atama ve etiket olayları mevcut biçimleriyle aynı işlemde kaydedilir.

## Sonuçlar

Yanıt değerlerini düzenleme aynı rotaya kendi doğrulamasıyla eklenir. Gerçek değişiklik içermeyen metadata isteği mevcut revizyonu ve değerleri döndürür.
