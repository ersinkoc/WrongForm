# ADR 0587 — Sürümlü builder istemleri

Durum: Kabul edildi

## Bağlam

Builder üretim, düzenleme ve sohbet talimatları sunucu kodunda gömülü. Aynı talimatlar özellik bazında sürümlenebilmeli ve dağıtım paketinde bulunmalı.

## Karar

Her builder özelliğinin seçili sürümü `prompts/<feature>/<version>.md` dosyasından okunur. JSON biçimindeki ön madde kimlik, sürüm ve model yeteneği ipuçlarını taşır. Geçersiz metadata üretimi başlatmaz.

## Sonuçlar

Üç mevcut istem ilk dosya sürümüne taşınır. Sonraki sürümler özellik başına seçilebilir.
