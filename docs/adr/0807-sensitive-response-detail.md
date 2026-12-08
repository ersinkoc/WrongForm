# ADR 0807 — Yanıt ayrıntısında hassas alan erişimi

Durum: Kabul edildi

## Bağlam

Yanıtlar eski düz metin biçimiyle veya kuruluş anahtarıyla korunan biçimle bulunabilir. Ayrıntı ucu iki biçimde de yayın şemasına ve güncel çalışma alanı izinlerine göre görünüm sunmalıdır.

## Karar

`submissions:read_sensitive` izni olmadan açık değerler ve hassas alan yer tutucuları döner. Korumalı satırlarda yer tutucular şemadan ve açık tekrar yapısından üretilir. İzinli erişimde şifreli bölüm aynı işlemde açılır. Hassas bölüm bulunduğunda aktör ve yanıt kimliğiyle `submission.sensitive_read` kaydedilir. Denetim kaydı alan değeri taşımaz.

Yayın şemasında hassas e-posta alanı varsa ayrıntının türetilmiş e-posta sütunu maskelenir. Hassas ek alanı bulunduğunda kısıtlı ayrıntıda yalnız açık alan değerlerine bağlı ekler listelenir.

## Sonuçlar

Yanıt ayrıntısı eski ve korumalı satırlara hizmet eder. Şifreli yazmanın ve diğer yanıt tüketicilerinin geçişi ayrı görevlerde tamamlanır.
