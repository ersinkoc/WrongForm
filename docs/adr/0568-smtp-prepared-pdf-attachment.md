# ADR 0568 — SMTP ile hazırlanmış PDF ekini taşıma

Durum: Kabul edildi

## Bağlam

Alındı e-postası özel depoda doğrulanan yanıt PDF’sini mevcut SMTP sağlayıcısıyla gönderebilmeli.

## Karar

Bildirim eki, dosya kimliğine ek olarak hazırlanmış PDF baytlarını ve güvenli dosya adını taşıyabilir. SMTP, alındı e-postasında en çok 8 MiB boyutlu tek PDF’yi dosya eki olarak kodlar. Ek baytlarının kaynağını ve alıcının uygunluğunu konak belirler. Eklenti MIME türü, dosya adı, PDF başlığı ve taşıma boyutu sınırlarını denetler.

## Sonuçlar

PDF içeriği mevcut SMTP üzerinden taşınır. Ekli ve eksiz mesajlar aynı teslim ve hata akışını kullanır.
