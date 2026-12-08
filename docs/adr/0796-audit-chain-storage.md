# ADR 0796 — Denetim zincirini aynı işlemde sakla

Durum: Kabul edildi

## Bağlam

Mevcut audit kayıtları veritabanında yalnız eklenebilir. Faz 7 zinciri yükseltme öncesi kayıtları ve olağan yazım yollarını kapsar.

## Karar

- PostgreSQL her ekleme işleminde başarılı audit satırlarından kuruluş başına artan sırayla özet üretir. Kuruluş kilidi aynı kapsamın eşzamanlı yazımlarını sıralar. Platform için ayrı zincir vardır.
- Özet SHA-256 ile hesaplanır. Önceki 32 baytın ardından UTF-8 PostgreSQL JSONB dizisi gelir. Dizi sırasıyla kimlik, kuruluş, ondalık sıra, saniye cinsinden UTC epoch, aktör, aksiyon, hedef türü, hedef kimliği, veri, IP ve kaynak olay kimliğini içerir.
- İlk özet tohumu kuruluş için wrongform-audit: öneki ve kuruluş kimliği, platform için wrongform-audit:platform metninin SHA-256 sonucudur.
- Ayrı zincir tablosu yalnız veritabanı yazımını alır. Yükseltme eski kayıtların özetini tabloya ekler. Denetim verisinin salt ekleme kilidi ve RLS kuralları yürürlükte kalır.

## Sonuçlar

Yeniden teslim ve geri alma denetim kaydıyla aynı sonucu verir. Kuruluş doğrulaması audit tablosu ve bağımsız zincir satırlarını karşılaştırarak ilk etkilenen sırayı döndürür.
