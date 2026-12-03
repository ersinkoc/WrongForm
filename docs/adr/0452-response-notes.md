# ADR 0452 — Yanıtın zaman çizelgesine not ekleme

Durum: Kabul edildi

## Bağlam

Ekip üyeleri yanıtla ilgili bağlamı çalışma alanındaki diğer okuyuculara iletmek ister.

## Karar

Yanıtın Geçmiş sekmesine `submissions:comment` izniyle düz metin not eklenir. Uç nokta etkin yanıtı kuruluş ve çalışma alanıyla doğrular. Notun metni ve yazan kimliği `submission_events` tablosuna `note` olayı olarak kaydedilir. Oluşturma `Idempotency-Key` ile tekrar edilebilir ve yalnız not kimliğiyle zamanını döndürür.

Aynı işlemde `submission.note_added` olayı yalnız not kimliğiyle yazılır. Arayüz notu kaçışlı metin olarak gösterir ve başarılı eklemede zaman çizelgesini yeniler.

## Sonuçlar

Not, yanıt değerlerini ve revizyonunu değiştirmez. Denetim olayı not metnini taşımaz.
