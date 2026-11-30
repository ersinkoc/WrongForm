# 0030 — Eklenti migration izolasyonu

Durum: Kabul edildi

## Bağlam

Kurulum bağlantısı çekirdek DDL ve ledger yazabilir. Eklenti SQL'i daha dar yetkiyle aynı transaction içinde çalışmalıdır.

## Karar

Kurulum akışı her eklenti için oturum açamayan bağımsız bir şema sahibi kullanır. Eklenti SQL'i bu rolün sahip olduğu, PUBLIC çalıştırma yetkisi kaldırılmış geçici PostgreSQL fonksiyonundan çağrılır. Kayıt çekirdek yetkisiyle ve aynı transaction'da yazılır.

## Sonuçlar

Eklenti DDL'si yalnız kendi kalıcı şemasını değiştirebilir. Başarısız migration, DDL ve kayıtları birlikte geri alır. Sunucu modülleri migration'lar tamamlanınca yüklenir.
