# ADR 0906 — Sunucu gönderimini yayımlanmış betik sürümüne bağla

Durum: Kabul edildi

## Bağlam

Etkin bir betik sürümünün daha sonra değişmesi, önceden yayımlanan formun doğrulama ve onay çıktısını değiştirmemelidir.

## Karar

Gönderim, yayımlanmış formdaki fonksiyon adı, betik kimliği, değişmez sürüm ve kaynak özetini kuruluş içinde çözer. Aynı hazırlanmış fonksiyonlar doğrulama ve onay metninde kullanılır. Eksik eşleşme gönderimi durdurur.

## Sonuçlar

Eski boş kilitli formlar çalışmaya devam eder. Onay yanıtı betik kaynağını taşımaz.
