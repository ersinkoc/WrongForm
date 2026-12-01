# 0144 — Realtime taslak protokolü

Durum: Kabul edildi

## Bağlam

HTTP taslak uçları, işlem satırlarını ve gruba bağlı makbuzu taşıyor. Realtime taslağındaki `ack` ve geçmiş örnekleri, bu makbuz ve revizyonları istemci store'una iletmek için gereken alanları farklı biçimlerde gösteriyordu.

## Karar

- Realtime gövdesi aynı işlem girdisini, revizyonlu op satırlarını ve makbuzu kullanır. WebSocket `ack` bir makbuz taşır. Yetki, veto veya başka istek hataları `reject` olarak bildirilir.
- `joined.missed` ve `ops.items`, artan ve kesintisiz en çok 1.000 op satırı taşır. Geçmiş son revizyonda biter. `ack.receipt.applied` aynı işlem kimliğini taşır ve makbuz revizyonunda biter.
- Kimlikler ve alanlar ortak vld şemalarıyla doğrulanır. UTF-8 metin mesajı üst sınırı 1 MiB'dir. Gönderilecek geçmiş bu sınıra girmiyorsa gateway tam işlem gruplarıyla bölebilir veya `resync` yollar.
- Presence bağlantı kimliği sunucu tarafından üretilir. Yorum bildirimi form ve yorum kimliğini taşıyarak güncel listenin yeniden okunmasını sağlar.

## Sonuçlar

Protokol katmanı mevcut taslak API'siyle geliştirilebilir. Gateway bağlantısı ve çok süreçli teslim, faz planındaki gateway görevinde doğrulanır.
