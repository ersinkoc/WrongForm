# ADR 0473 — İş başvurusu provasını dağıtım kontrolüne bağla

Durum: Kabul edildi

## Bağlam

Uçtan uca iş başvurusu provası PDF öncesi fazın teslim zincirini doğrular. Pull request ve ana dal değişikliklerinde aynı zincirin otomatik doğrulanması gerekir.

## Karar

Dağıtım işi, mevcut Compose kurulum provalarının ürettiği yerel imajı yeniden kullanır. SDK derlemesinden sonra başvuru provasını on koşu için başlatır. Prova kendi Compose kurulumunu açar ve kapatır.

## Sonuçlar

Başvuru, e-posta, imzalı webhook, gelen kutusu ve XLSX zincirindeki hatalar dağıtım işini ve bu işe bağlı `verify` kontrolünü başarısız kılar.
