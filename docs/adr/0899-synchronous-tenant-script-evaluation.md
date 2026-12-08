# ADR 0899 — Hazır WASM ile eşzamanlı betik değerlendirmesi

Durum: Kabul edildi

## Bağlam

Form motorunun fonksiyonları eşzamanlıdır. QuickJS-WASM ilk yüklemede eşzamansız hazırlanır.

## Karar

Bağdaştırıcı hazırlık çağrısında WASM'i yükler ve eşzamanlı bir değerlendirme fonksiyonu döndürür. Her değerlendirme yeni yalıtılmış çalışma zamanı kullanır. Yönetim denemesi ve kaynak denetimi aynı sınır ve hata biçimlerini kullanır.

## Sonuçlar

Form motoru WASM modülünü doğrudan yüklemeden fonksiyon çağrısı yapabilir. Yönetim denemesinin mevcut API'si korunur.
