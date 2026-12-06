# ADR 0505 — Builder'da baskı ayarları ve kâğıt kılavuzu

Durum: Kabul edildi

## Bağlam

Baskı ayarları alan denetiminden ayrı bir Builder sekmesinde düzenlenir. Kâğıt, yön ve kenarların etkisi taslakta hemen görünmelidir.

## Karar

Baskı sekmesi mevcut `form.set` ve `form.unset` işlemleriyle yalnız değişen yolları yazar. Kenar ve şablon metni odağı kaybettiğinde kaydedilir. Bilinen kâğıt boyutları ve kenar boşluklarıyla ölçeklenen yerleşim kılavuzu yerel taslağı hemen kullanır. Sayfa görselleri P4-T05'in kalan kapsamındadır.

Şablon seçili form dili üzerinden güncellenir, diğer diller korunur. Üstbilgide varsayılan seçimi tüm özel dil şablonlarını kaldırır ve geri alma yoluyla döndürülebilir.

## Sonuçlar

Baskı ayarları yayınlama ve eşzamanlı taslak davranışını paylaşır. Salt okunur editörde kılavuz ve değerler görülebilir.
