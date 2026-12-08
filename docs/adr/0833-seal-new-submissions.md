# ADR 0833 — Yeni yanıtları ilk yazımda mühürle

Durum: Kabul edildi

## Bağlam

Korumalı yanıt zarfı, katılımcı ve yönetim düzenlemeleri, gizlilik arşivi ve makbuz yollarında desteklenir. Asıl gönderim doğrulama, dosya bağlama ve makbuz için kanonik değerleri kullanır.

## Karar

Doğrulanan yanıtı ilk yazımda aynı kuruluş işlemi içinde mühürle. Açık projeksiyonu, şifreli zarfı ve korumalı e-posta HMAC özetlerini birlikte yaz. Doğrulanmış iletişim adresi ayrı oturum kanıtından gelir. Form alanından türetilen açık adresi yalnız alan açık projeksiyondaysa liste metadata'sına yaz. Gereken makbuz adresini teslim için ayrı şifrele.

## Sonuçlar

Yeni gönderimde hassas cevap açık `values` nesnesine veya e-posta metadata kopyasına yazılmaz. Dosya doğrulaması ve özgün makbuz çalışır. Geçmiş yazılı yanıtların dönüşümü ayrı bir işlemdir.
