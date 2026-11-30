# 0038 — Tipli iş tanımları

Durum: Kabul edildi

## Bağlam

İş payload'ı pg-boss tarafından JSON olarak saklanır. Bir vld şemasının girdisi ve çıktısı farklı tiplerde olabilir.

## Karar

İş tanımları mevcut eklenti registry'sine kaydedilir. Kuyruğa JSON girdinin doğrulanmış kopyası yazılır. Worker aynı şemayla bu girdiyi parse eder ve çıktıyı handler'a verir. Cron tanımı boş nesne girdisiyle doğrulanır.

## Sonuçlar

İş verisi eklenti ad alanında kalır. Yeniden teslim vld dönüşümünü saklanan girdiye uygular. Geçersiz kron payload'ı çalışma öncesi reddedilir.
