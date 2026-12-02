# 0205 — Alanın kullanılabilirliğini ve düzenlenebilirliğini ayarla

Durum: Kabul edildi

## Bağlam

Motor görünürlük, kullanılabilirlik, zorunluluk ve salt okunur koşullarını biliyor. Görsel düzenleyici bunların ortak karşılaştırmalarını kullanır. Şemadaki görünürlük ve kullanılabilirlik değerleri ifadedir.

## Karar

- Mantık sekmesine kullanılabilirlik ve salt okunur panelleri eklenir. Sabit veya koşullu durum ortak alan, işlem ve değer seçicileriyle ayarlanır.
- Görünürlük ve kullanılabilirlik sabitleri `true` ve `false` WFX dizgeleriyle kaydedilir. Düzenleyici kayıtlı boolean ifadelerini ilk seçime yansıtır.
- Sonuçlar motorun mevcut etkin değer ve doğrulama kurallarıyla önizlenir. Kayıt ve geri alma taslak işlem zincirini kullanır.

## Sonuçlar

Form sahibi bir alanın görünürlüğünü, doldurulabilirliğini ve düzenlenebilirliğini ayrı koşullarla yönetebilir.
