# ADR 0935 — Denetim kaydının bölümler arasında tekilliği

Durum: Kabul edildi

## Bağlam

Denetim kaydı, kayıt kimliğini, varsa kaynak olay kimliğini ve kuruluş içindeki sırasını ayrı ayrı tekil tutar. Zaman bölümü bu tekillikleri kendi fiziksel anahtarlarıyla sağlayamaz.

## Karar

`core.audit_log_event_keys` kimlik, kuruluş, sıra, kaynak olay ve UTC olay zamanını saklar. Kimlik birincil anahtar olur. Kaynak olay kimliği boş olmadığı zaman tekildir. Kuruluş ve sıra birlikte tekildir ve platform kayıtları aynı boş kuruluş kapsamını paylaşır. Yeni denetim satırı kimliğini aynı işlemde kaydeder. Denetim zincirinin yazımı ayrıca korunur.

## Sonuçlar

Uygulama özel kimlik tablosuna doğrudan erişmez. Tarihsel satırların hazırlanması ve bölüm geçişi ayrı işlemlerdir. Var olan denetim satırları, zincir ve kaynak olayın tekrar gönderim davranışı değişmez.
