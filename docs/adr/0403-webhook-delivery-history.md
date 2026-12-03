# ADR 0403 — Webhook teslim geçmişi ve tekrar

Durum: Kabul edildi

## Bağlam

Kuruluş yöneticisi eski teslimin sonucunu inceleyip yeni bir gönderim deneyebilir. Alıcı aynı olayı imzalanmış olay kimliğiyle ilişkilendirir.

## Karar

`webhooks:manage` izni aynı tenant ve endpoint kapsamındaki teslim özetlerini ve deneme durumlarını okur. Geçmiş ham gövde, sır ve yanıt içeriği taşımaz.

Yetkili yeniden gönderim yalnız sonuçlanmış teslimi, etkin endpoint ve aynı hedef URL için yeni bir teslim kimliğiyle kuyruğa alır. Olay kimliği, izinli gövde ve kaynak teslim bağı korunur. İdempotent isteğin tekrarı ilk oluşturulan teslimi verir. Normal olay planı eski tekilleştirme anahtarını kullanmaya devam eder.

## Sonuçlar

Başka bir hedefe istemeden eski olay taşınmaz. Denemeler kaynak teslim ve yeni teslim için ayrı görünür.
