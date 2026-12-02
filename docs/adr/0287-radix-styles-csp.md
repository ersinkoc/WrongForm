# ADR 0287 — Radix açılır katmanlarında CSP nonce’u

Durum: Kabul edildi

## Bağlam

Derlenmiş yönetim uygulamasında Radix Select kaydırma alanı ve açılır katmanın sayfa kaydırma denetimi stil elemanı üretir. İkisi de Chrome'da CSP tarafından engelleniyordu.

## Karar

Yönetim JavaScript'i kendi belgesinin import map nonce’unu başlangıçta UI yardımcı işlevine verir. UI, Radix Select.Viewport ve Radix'in kullandığı kaydırma bağımlılığına aynı nonce’u desteklenen API’lerle iletir. Mevcut HTTP CSP başlığı kullanılmaya devam eder.

- Radix [nonce desteği](https://github.com/radix-ui/primitives/pull/2728) ve kaydırma bağımlılığının [get-nonce API’si](https://github.com/theKashey/get-nonce).

## Sonuçlar

Portal menüler aynı belgenin stil politikasına uyar. Derlenmiş gerçek tarayıcı senaryosu seçim sırasında CSP ihlalini denetler.
