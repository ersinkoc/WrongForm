# ADR 0826 — Katılımcı düzenlemesinde şifreli yanıtı koru

Durum: Kabul edildi

## Bağlam

Yönetim, şifreli yanıtları güncellenen hassas değerleri yeniden mühürleyerek düzenler. Katılımcının mevcut düzenleme ve ekip düzeltme bağlantıları da aynı yayın ve revizyon denetimlerine tabidir.

## Karar

Geçerli düzenleme kanıtını yanıt satırı kilitliyken ve şifreyi açmadan önce denetle. Açılan her zarf için katılımcı aktörü ve yanıt kimliğiyle denetim yaz. Mevcut düzenleme kapsamı ve revizyon denetimlerini kullan. Şifreli yanıtın değer değişikliğini aynı kaydetme işlemi içinde güncel anahtarla yeniden mühürle.

## Sonuçlar

Geçerli bağlantı özgün yayının değerlerini kullanarak mevcut düzenleme akışını sürdürür. Hatalı veya süresi bitmiş bağlantı zarfı açamaz. Hassas alanın içeriği zaman çizelgesine veya outbox olayına yazılmaz.
