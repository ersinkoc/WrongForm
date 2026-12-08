# ADR 0786 — Günlük iş akışı özeti

Durum: Kabul edildi

## Bağlam

Sık iş akışı e-postaları alan üye bildirimleri tek günlük e-postada toplayabilmelidir.

## Karar

E-posta açıkken hesap sahibi günlük özeti seçebilir. Olaylar kuruluş, üye ve UTC günü başına bir kalıcı gruba yazılır. Önceki günün grubu 08.00 UTC sonrasında mevcut SMTP işine bir kez aktarılır. Teslim anında kanal, üyelik, kaynak erişimi ve açık görev durumu tekrar doğrulanır.

## Sonuçlar

Uygulama zili hemen güncellenir. E-posta yalnız erişilebilir olayların sayısını ve giriş gerektiren bağlantıları taşır. Yanıt değerleri ve alıcı adresi kalıcı iş verisine eklenmez.
