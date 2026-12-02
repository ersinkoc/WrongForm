# 0202 — Önizlemede form dilini seç

Durum: Kabul edildi

## Bağlam

Form şeması bir varsayılan dil ve kullanılabilir diller taşır. Form sahibi, diğer dillerdeki metinleri ve aynı form akışını düzenleyiciden deneyebilmelidir.

## Karar

- Önizleme formun varsayılan dilinde açılır. Birden çok dil varsa klavyeyle kullanılabilen seçici dilleri kendi adlarıyla listeler.
- Seçim motor bağlamını, sayfa şeridini, alan denetimlerini ve önizleme mesajlarını belirler. Form metninde mevcut varsayılan dil kullanılır.
- Dil değişikliği tarayıcıda yeni deneme başlatır. Seçim düzenleyici oturumundadır ve taslağa yazılmaz.

## Sonuçlar

Form metni, yerel biçimler ve doğrulama mesajları önizlemede birlikte denenebilir.
