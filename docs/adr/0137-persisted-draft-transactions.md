# 0137 — Revizyonlu taslak kaydı ve işlem makbuzları

Durum: Kabul edildi

## Bağlam

İstemci aynı düzenlemeyi yeniden gönderebilir. Dönüşüm, istemcinin düzenlemeye başladığı şemanın kendisini de gerektirir.

## Karar

- Tenant kapsamındaki form satırı kilitlenir. Kayıtlı ters işlemler tabanı elde eder. Boşluk, eski taban, grup ortası veya güvenle kurulamayan taban yeniden eşitleme ister.
- Makbuz tenant, form ve grup kimliğine bağlıdır. İlk yanıt aynı doğrulanmış aktöre ve aynı içerik özetine yeniden verilir. Boş kabul ve dönüşüm reddi de makbuz üretir.
- Sunucu `builder-core` public API'sini kullanır. Etkin eklentiler işlemin mevcut bağlantısında çözülür. Hook sonrasında aynı op kimlikleri ve sırası doğrulanır, tersler yeniden hesaplanır.
- Taslak, geçmiş ve makbuz atomik yazılır. PostgreSQL bildirimi commit ile teslim edilir.

## Sonuçlar

Tekrarlar yeni revizyon üretmez. İstemci, kesintisiz geçmiş alamazsa güncel taslağı yeniden çeker.
