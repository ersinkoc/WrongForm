# ADR 0595 — Kuruluş anahtarı için AI kota muafiyeti

Durum: Kabul edildi

## Bağlam

Kuruluş sağlayıcı anahtarını gizli kasaya kaydedebiliyor. Planın kendi anahtarına verdiği muafiyetin üretim rezervasyonunda uygulanması gerekir.

## Karar

Muafiyet iki koşulu birlikte gerektirir. Planın `byokUnlimited` alanı açık olmalı ve çağrılan sağlayıcının doğrulanmış yapılandırması kuruluşun şifreli anahtarını almalıdır. Yedek sağlayıcı kendi yapılandırmasıyla değerlendirilir.

Anahtar kaynağı ve muafiyet makbuza boolean olarak yazılır. Anahtar veya plan değişiklikleri açılmış rezervasyonların muafiyetini değiştirmez. Model üretimi, muhasebe ve maliyet hesabı mevcut işlemlerini sürdürür.

## Sonuçlar

Kota muafiyeti varsayılan kapalıdır. Muaf denemede kota sayacı ayrılmaz ve uzlaştırılmaz. Model sağlayıcı anahtarı günlük, olay, cevap veya kullanım makbuzuna yazılmaz.
