# ADR 0936 — Yanıtın bölümler arasında tekilliği

Durum: Kabul edildi

## Bağlam

Yanıt tablosuna birden çok işlem kuruluş ve yanıt kimliğiyle bağlıdır. Formun yanıt numarası ile düzenleme ve takip bağlantısı özetleri bölüm zamanından bağımsız tekildir.

## Karar

`core.submission_keys` yanıt kimliğini, kuruluşu, formu, numarayı, oluşturulma zamanını ve varsa düzenleme ile takip özetini saklar. Yanıt kimliği ve mevcut tekil başvurular dizinde korunur. İlgili satır değişiklikleri aynı işlemde dizine yansır. Düzenleme ve takip kanıtları açık olarak kaydedilmez.

## Sonuçlar

Uygulama özel dizine doğrudan erişmez. Yanıt içeriği, durum, denetim ve depolama davranışı korunur. Tarihsel doldurma ve bağlı tablolardaki yabancı anahtar geçişleri ayrı adımlardır.
