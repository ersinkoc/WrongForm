# ADR 0544 — PDF yerleşim kaynağını forma özel tut

Durum: Kabul edildi

## Bağlam

Tasarımcının yüklediği PDF, yerleşim düzenlemesinde okunmalı ve yayımlanacak şablonun kaynağı olmalı.

## Karar

Kaynak PDF mevcut özel dosya deposuna, `template` sahibi türü ve form kimliğiyle yazılır. Uçlar form okuma ve belge yönetme yetkisini birlikte arar. Dosya boyutu, türü, sayfaları ve şifre durumu kabul öncesinde doğrulanır. Mevcut dosya kabul kancası ve tarama hükmü korunur. Temiz kaynak okumasında tenant, form, dosya sahibi, boyut ve SHA-256 doğrulanır. PDF alan önerileri hassas veya basılmayan alanları içermez.

## Sonuçlar

Karantina durumu ve dosya üstverisi görülebilir. Ayrıntı ucu yalnız sayfa ölçülerini, AcroForm alanlarını ve eşleme önerilerini verir. Kaynağın ham baytları belge işçisi ile önizleme işlevinin özel girdisi olarak kalır.
