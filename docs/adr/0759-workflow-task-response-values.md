# ADR 0759 — Görev kararında yanıt düzenleme

Durum: Kabul edildi

## Bağlam

Yayımlanmış karar adımı düzenlenebilir yanıt anahtarlarını belirtebiliyor. Görev sahibi bu alanlara yaptığı düzenlemeyi kararıyla birlikte iletebilmeli.

## Karar

Görev sahibinin `submissions:edit` izni ve yayımlanmış görev anahtarları birlikte uygulanır. Yanıt düzenleyicisi özgün yayın ve revizyonu kullanır. Kilitli, doğrulanmış ve dosya alanları mevcut yanıt düzenleme kurallarına bağlıdır. Sunucu aynı kurallarla doğrular. Yanıt değişikliği ve karar tek işlemde yazılır ve mevcut yanıt düzenleme denetimi kullanılır.

## Sonuçlar

Eşzamanlı düzenleme revizyon uyuşmazlığı üretir. Görev sahibi alan değişikliği yapmadan karar verebilir.
