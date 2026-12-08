# ADR 0862 — Kuruluş güvenlik politikasını sakla

Durum: Kabul edildi

## Bağlam

Kuruluş güvenliği ayarları, platform politikası ve mevcut kuruluşların oturum davranışıyla uyumlu bir kayıt biçimi gerektirir.

## Karar

Kuruluşun mevcut RLS korumalı satırında doğrulanmış politika nesnesini sakla. Boş miras kaydı platform oturum süresini, iki MFA yöntemini ve nötr kuruluş ayarlarını alır. Açık ayar platform oturum sınırını aşamaz. Sınır daha sonra düşürülürse etkin süre yeni sınırla kısıtlanır. Ağ listesi CIDR olarak doğrulanır. Güncel kuruluş revizyonu ve denetim kaydı aynı işlemde kullanılır.

## Sonuçlar

Eski kuruluş kaydı otomatik olarak yeni kısıt nedeniyle kilitlenmez. Politika uygulaması yönetim, oturum ve istek geçişlerine ayrı adımlarda bağlanır.
