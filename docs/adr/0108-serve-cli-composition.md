# 0108 — CLI üzerinden sunucu başlatma

Durum: Kabul edildi

## Bağlam

Dağıtım komutunun mevcut API ve worker bileşimini kullanarak sürece ait havuzları ve sinyalleri yönetmesi gerekir.

## Karar

Açık JSON dağıtım dosyası `@oxog/config` ile ayrıştırılır ve mevcut WrongForm şemasından geçer. CLI uygulama ile platformun doğrudan rol bağlantılarını kurar. Migration bağlantısı ve iki çalışma zamanı bağlantısı, veritabanına özgü geçici transaction kilidini paylaşarak hedef eşitliğini kanıtlar. Kuyruk ve outbox dinleyicisi platform rolündedir.

HTTP ve worker modları mevcut sunucu bileşimini ve ortak sinyal döngüsünü kullanır. HTTP dağıtımları yalnız dinleyici açan modlarda yüklenir. CLI hazır süreç adresini ve modunu verir.

## Sonuçlar

CLI aynı dağıtımla API, worker ve birleşik süreç çalıştırır. `wrongform.config.ts` ve ortam yükleyicisi P1-T07g kapsamında izlenir.
