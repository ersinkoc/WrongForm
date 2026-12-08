# ADR 0776 — Yayın iznine bağlı toplu onay

Durum: Kabul edildi

## Bağlam

Bir üye düşük sürtünmeli onayları birlikte işleyebilir. Yayın, hangi adımlarda toplu karar verilmesini istediğini belirler.

## Karar

- Onay adımı `allowBulk` ayarını taşır. Eski yayınlarda ve yeni varsayılanda kapalıdır.
- Kullanıcı 1–50 açık görev seçebilir. Yetki, görevin sahibi ve kaynak yanıt erişimi her karar için normal yöntemle doğrulanır.
- Toplu işlem, yorum zorunlu adımı veya alan değişikliği kabul etmez. Hata, önceki kararlar dahil işlemin tamamını geri alır. Çalıştırma kilitleri sabit sırada alınır.

## Sonuçlar

Her karar kendi zaman çizelgesi ve bildirim olayını yazar. Kapalı ve dış katılımcı görevleri seçim denetimini taşımaz.
