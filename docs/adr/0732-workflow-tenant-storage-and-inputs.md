# ADR 0732 — Akış verileri ve kalıcı çalışma girdileri

Durum: Kabul edildi

## Bağlam

Bir akış sürümü, başlayan çalıştırma ve eşzamanlı tamamlanma girdileri yeniden başlatma sonrası aynı kapsamda kalmalıdır.

## Karar

Form, tanım, sürüm, çalıştırma, görev ve bekleme ilişkileri kuruluş anahtarıyla bağlanır. Sürüm ve girdi içeriği uygulama rolüne değişmezdir. Olay tekrarları çalıştırma tetikleme anahtarıyla, her iş sonucu çalıştırma içindeki girdi anahtarıyla tekilleşir. Girdi sırası kalıcı kimlik ve işlenme işareti taşır.

## Sonuçlar

Her tablo RLS ile korunur. Yanıt ilişkisi mevcut bölümleme kararı uyarınca birleşik sorgu ve yazma denetimine dayanır. Bu göç mevcut yanıtları veya diğer verileri değiştirmez.
