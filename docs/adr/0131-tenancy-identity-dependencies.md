# 0131 — Kuruluş yönetiminin kimlik bağımlılıkları

Durum: Kabul edildi

## Bağlam

Kuruluş yönetiminin ana görevi kimlik servisinin tüm alt işlerine bağlanmıştı. Kuruluş ve çalışma alanı uçları, oturumdan çözülen aktör ve etkin tenant ile çalışır. Platform uçları doğrulanmış MFA ister. İlk sahip akışı davet teslimi ve giriş bağlantısı kullanır.

## Karar

P1-T18'in kimlik bağımlılıkları MFA doğrulaması, e-posta bağlantısıyla giriş, bildirim teslimi ve yönetim oturumu işlerine bağlanır. P1-T17, TOTP faktörü kaldırmayı da içeren kendi kabul kapsamını korur.

## Sonuçlar

P1-T18 için rol matrisi, kapsam aşımı ve askıya alma kabulü mevcut HTTP ve PostgreSQL testleriyle ayrı doğrulanır. Faz 1'in kimlik ve CI kabulü kendi görevlerinde izlenir.
