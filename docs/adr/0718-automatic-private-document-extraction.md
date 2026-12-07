# ADR 0718 — Temiz yanıt ekinin otomatik analizi

Durum: Kabul edildi

## Bağlam

Yanıt gönderildiğinde özel eki hâlâ tarama sırasında olabilir. Yayımlanmış otomatik çıkarım temiz dosyayla başlamalıdır.

## Karar

Gönderim ve daha sonra eklere ait temiz tarama olayı aynı yayımlanmış planı ve yanıt kaydını çözer. Kimlikler, plan, ek ve revizyon kuyrukta taşınır. Her plan ve ek için tek iş kimliği özgün gönderim olayından türetilir. Mevcut belge okuyucusu, özel depolama doğrulaması, raster ve gizlilik kontrolleri uygulanır.

## Sonuçlar

Modelden önce ve sonucu yazarken yanıt revizyonu, etkin yayın katkıları ve kaynağın özeti doğrulanır. Çıkarım sonucu kaynak kimliğiyle saklanır. Son tamamlanmış model makbuzu işin modelini gösterir. Aynı istek grubundan diğer sayfa makbuzlarına erişilir. Otomatik uygulama ayrı bir işlemdir.
