# ADR 0559 — Yayımlanmamış PDF yerleşimini prova et

Durum: Kabul edildi

## Bağlam

Kullanıcı, çizilen kutuların gerçek çıktısını şablonu yayımlamadan önce görebilmeli.

## Karar

Mevcut form taslak provası isteği `layout: 'overlay'` ve bir yerleşim tanımıyla çağrılır. Form ve belge yönetim izinleri uygulanır. Sağlayıcı kaynağın ölçülerini ve eşlemeleri doğrular. İkili üretim, formun basılabilir örnek veya yetkili yanıt kapsamıyla aynı özel PNG akışına girer.

## Sonuçlar

Prova için şablon, çıktı dosyası veya iş kaydı oluşturulmaz. Tür belirtilmediğinde önceki tasarlanmış prova tanımı ve davranışı korunur.
