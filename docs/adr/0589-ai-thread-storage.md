# ADR 0589 — Kuruluş kapsamlı AI sohbet kayıtları

Durum: Kabul edildi

## Bağlam

Builder sohbeti şu anda tarayıcı geçmişini taşır. Sunucu geçmişi saklamaya geçtiğinde kullanıcı, kuruluş ve konu bağlarının korunması gerekir.

## Karar

`core.ai_threads` satırı kuruluş, kullanıcı, konu ve AI özelliğine bağlıdır. Mesaj alanı en fazla 200 öğeden oluşan bir JSON dizisidir. Revizyon taşıyan güncellemeler mesajlar, revizyon ve güncelleme zamanı sütunlarıyla sınırlıdır.

Uygulama rolü erişiminde RLS kuruluş kimliğini denetler. Konu ve kullanıcı denetimi uygulamanın sohbet sorgularında ayrıca uygulanır.

## Sonuçlar

Sohbet arayüzü mevcut kayıtlar için sunucu revizyonunu kullanabilir. Bu migration bir temizlik işi eklemez.
