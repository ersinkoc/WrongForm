# ADR 0645 — Hazır PDF işini oluşturulan forma bağla

Durum: Kabul edildi

## Bağlam

Baskı yerleşimi aynı PDF ve doğrulanmış kaynak kutularından başlamalıdır. Form oluşturma isteği zaman aşımı veya eşzamanlı tekrar yüzünden iki form yazmamalıdır.

## Karar

Form oluşturma isteği hazır işin kimliğini taşır. Sunucu aynı kuruluş, çalışma alanı ve başlatan kimlikle işi kilitler, kayıtlı öneriyi mevcut işlem doğrulamasıyla uygular ve oluşan formu iş kaydına bağlar. Tekrarlanan istekte güncel form yetkisi ayrıca doğrulanır.

## Sonuçlar

Her iş bir form açar. Kaynak PDF iş kapsamında kalır. Özgün PDF'yi belge tasarımcısına almak ayrı, yetkili eylemdir.
