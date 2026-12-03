# ADR 0399 — Webhook gönderici eklentisi

Durum: Kabul edildi

## Bağlam

Çekirdek worker, endpoint'e ait şifreli sır ve planlanmış JSON gövdesini tenant kapsamında açar. İmza ve taşıma, webhook eklentisinin sorumluluğudur.

## Karar

Onaylı `webhooks` eklentisi kurulum sırasında `ctx.webhookTransport.registerSender` çağrısıyla çekirdeğe gönderici kaydeder. Hizmet eklentilere açık servis arayüzünden erişilebilir değildir. Çekirdek çağrısı, tenant bağlamı ister. Sır yalnız ilgili çağrı için göndericiye verilir. Eklenti Unix saniyesini ve UTF-8 gövdeyi HMAC-SHA256 ile imzalar ve aynı gövde metnini `post` cephesine verir.

## Sonuçlar

Deneme ve abonelik yetkisi çekirdekte kalır. İmza, sır ve cevap gövdesi teslim geçmişine yazılmaz.
