# ADR 0644 — Yeni form penceresinde PDF içe aktarma

Durum: Kabul edildi

## Bağlam

Kullanıcı PDF ile form oluştururken iş arka planda sürer. Hazırlanan şemayı incelemek, formu oluşturmaktan ayrı bir adımdır.

## Karar

Form oluşturma penceresinde PDF kaynağı ayrı seçenektir. Kaynak alanında dosya seçimi, tarama ve sayfa ilerlemesi görünür. Aynı kullanıcı, kuruluş ve çalışma alanına ait iş kimliği sekme oturumunda tutulur. Sonuç mevcut AI form önizlemesi ve doğrulanan form oluşturma yolu üzerinden açılır.

## Sonuçlar

Pencere kapanınca iş sürer. Yeni bir PDF seçimi yerel takip kimliğini değiştirir. Kullanıcı önizlemeden sonra formu oluşturur.
