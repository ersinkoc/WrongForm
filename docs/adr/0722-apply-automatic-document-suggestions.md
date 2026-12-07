# ADR 0722 — Otomatik belge önerisini boş hedeflere uygula

Durum: Kabul edildi

## Bağlam

Yayındaki otomatik uygulama yeni belge verileriyle boş alanları doldurabilir. Yanıt sahibinin mevcut yanıtları ve koşullu alan davranışı korunmalıdır.

## Karar

Otomatik uygulama yalnız açık planın boş ve kilitsiz hedeflerine aday yazar. Normal yanıt doğrulayıcısı yayını, alan etkinliğini ve doğrulamaları yeniden değerlendirir. Doğrulama mevcut veya hedef dışı değerleri değiştirirse öneri kaydedilir ve yanıt yazılmaz. Dosya özeti, içerik revizyonu ve doğrulama bağlamı işlem öncesinde tekrar denetlenir.

## Sonuçlar

Uygulanan öneri ve sistem aktörlü normal yanıt güncelleme olayı aynı işlemde kaydedilir. Elle inceleme ve `autoApply: false` davranışı devam eder.
