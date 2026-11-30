# 0029 — Çekirdek migration kaydı

Durum: Kabul edildi

## Bağlam

İlk migration, kendi uygulama kaydının yazılacağı tabloyu oluşturur. Birden fazla sunucu aynı veritabanına birlikte başlayabilir.

## Karar

Kernel, veritabanı kapsamındaki transaction advisory lock'ını aldıktan sonra kaydı okur. SQL ve SHA-256 kaydı aynı transaction içindedir. Kaydedilmiş bir dosya değişirse yeni migration uygulanmaz.

## Sonuçlar

İlk kurulum ve tekrar çalıştırma aynı programatik girişten yürür. Başarısız SQL, uygulama kaydını ve o çalıştırmadaki DDL'yi geri alır.
