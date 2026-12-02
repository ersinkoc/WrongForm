# ADR 0255 — Forma bağlı yorum dizileri

Durum: Kabul edildi

## Bağlam

Tasarımcılar alan veya sayfayı tartışırken yorum bağlamını geri alınabilir düzenlemeler boyunca korumak ister.

## Karar

Yorumlar form ve kuruluş kapsamındadır. Okuma ve yazma mevcut form izinlerini kullanır. Kök yorum geçerli sayfa veya node'a bağlanabilir ya da form düzeyinde durabilir. Yanıtlar aynı köke bağlanır ve onun bağlamını alır. Aktif üyenin yalnız görünen adı döner. Metin düz metindir, bahsetmeler Faz 6'ya dek bildirim üretmez.

Okumada silinmiş bağlam işaretlenir. Arşiv yorumları yanıtlanabilir ve kökler çözülebilir veya yeniden açılabilir. Yorum oluşturma isteği mevcut idempotency anahtarını destekler. Değişen yorum kimliği işlem içi outbox olayına yazılır.

## Sonuçlar

Yorum değişikliği taslak revizyonunu ve yayın kayıtlarını etkilemez. Realtime teslim ve tasarım paneli bir sonraki alt görevde bağlanır.
