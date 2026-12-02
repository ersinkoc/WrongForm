# ADR 0291 — Onaylanan AI önerisinden form oluştur

Durum: Kabul edildi

## Bağlam

AI üretimi formu yalnız önizler. Kullanıcı onayından sonra boş taslağa uygulanan işlemlerin kaynağı ve ters işlemleri normal editör geçmişinde saklanmalı.

## Karar

Üretimin öneri olayı, başlangıç sayfası kimliğini, dilini ve modunu `base` içinde döndürür. Onay, normal form oluşturma uç noktasının `from.aiProposal` kaynağıdır. Gövde bu tabanı ve revizyonu 0 olan AI işlemini taşır.

Sunucu izinleri ve öneriyi güncel katalogla tekrar doğrular. Ön-uygulama hook’u veto edebilir. Hook işlemi değiştirirse kullanıcı yeni öneri ister. Form, işlem geçmişi, ters işlemler ve oluşturma olayı tek transaction'da saklanır. Normal idempotency anahtarı tekrar istekleri birleştirir.

## Sonuçlar

Yazılmamış bir önizleme form sayısını büyütmez. Başarısız öneri form oluşturmaz. Geçerli sonuç normal editörde aynı taslak ve revizyonla açılır.
