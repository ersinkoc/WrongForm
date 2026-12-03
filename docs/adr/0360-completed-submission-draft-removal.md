# ADR 0360 — Kaydedilen yanıtın taslağını kaldırma

Durum: Kabul edildi

## Bağlam

Başarılı form gönderimi, doğrulanmış cevabı ayrı bir kalıcı kayda alır. Dolduranın aynı oturumdaki taslak tablosu daha önce girilmiş ham değerleri barındırabilir.

## Karar

Yanıt, dosya sahipliği ve `submission.created` olayı aynı işlemde kalıcı kayda alınırken, yalnız doğrulanan tenant ve gönderen oturumuna ait `core.respondent_drafts` satırı silinir. İşlem geri alınırsa taslak kaydı da geri döner. PostgreSQL tetikleyicisi outbox'a yazılan `submission.created` olayından aynı işlemdeki yanıtı ve ilk dolduran oturumunu doğrular. Uygulama rolünün genel taslak silme yetkisi kapalı kalır. Tamamlanmış oturuma geç gelen otomatik taslak yazımı aynı oturum kilidi altında reddedilir. Kurulum sahibi 3 Aralık 2026 tarihinde bu kapsamı onayladı.

## Sonuçlar

Tamamlanmış yanıt arşivden açılır. Başarıyla kaydedilmiş yanıtın önceki ham taslağı kalıcı olarak kaldırılır.
