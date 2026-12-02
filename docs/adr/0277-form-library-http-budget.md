# ADR 0277 — Form kütüphanesinin HTTP gecikme bütçesi

Durum: Kabul edildi

## Bağlam

Bir kuruluşun bin formu bulunan kütüphanesinde sayfa değişimi ve çalışma alanı seçimi gecikmeden tamamlanmalı.

## Karar

Gerçek PostgreSQL ve yönetim oturumu ile 1.000 kayıtlık tenant kurulur. Isınma isteğinden sonra ilk ve sonraki sayfalar, erişim kapsamındaki çalışma alanları ve birleşik arama filtreleri ölçülür. Her başarılı isteğin yanıt gövdesi 300 ms altında tamamlanır.

## Sonuçlar

Denetim, sıralı ve tekrarsız cursor sonuçları, doğru arama ve çalışma alanı kapsamı ile birlikte PostgreSQL testinde çalışır.
