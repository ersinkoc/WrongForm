# ADR 0397 — Webhook için dış olay projeksiyonu

Durum: Kabul edildi

## Bağlam

İç outbox olayları kural ve iş akışları için dolduran verilerini taşıyabilir. Webhook alıcısının ihtiyacı olay türü ve kapsam kimliğidir.

## Karar

Çekirdek planlayıcı, izinli olayın ayrı bir zarfını üretir. Gönderinin form kimliği tenant kapsamında doğrulanır. Olay tipine göre yalnız durum, kimlikler, sayılar ve dosya tipi seçilir. Aktör kimliği, ham yanıtlar, etiket adları ve dolduran meta verileri dış gövdeye girmez.

Etkin endpoint olay ve form kapsamıyla eşleşirse tek teslim kaydı oluşturulur. Form bağı kurulmamış dosya olayları tenant geneli abonelikle eşleşebilir. Gönderim gövdesi metin, hedef adresi SHA-256 özeti olarak saklanır.

## Sonuçlar

Aynı outbox olayı yeniden işlendiğinde teslim tekilleştirilir. Ağ teslimi bekleyen kaydı kullanır ve hedefi yeniden doğrular.
