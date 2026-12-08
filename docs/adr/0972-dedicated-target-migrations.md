# ADR 0972 — Kuruluşa özel hedeflerde migration çalıştırma

Durum: Kabul edildi

## Bağlam

Özel veritabanı, trafik almadan önce aynı çekirdek ve eklenti şemasına ulaşmalıdır. Hazırlık, kuruluşun yönlendirme kararından bağımsız yürütülür.

## Karar

Kurulum `wrongform tenant-database migrate` ile bir hedefi veya adı sıralı tüm yapılandırılmış özel hedefleri seçer. Hedef bağlantıları ADR 0971'e göre doğrulanır. Çekirdek ve hazır eklenti migration'ları mevcut kurulum doğrulamasıyla çalışır. İzin gerektiren ve hedefte onayı eksik eklenti engelli olarak raporlanır.

## Sonuçlar

Her hedef kendi migration kaydını tutar. Bir hedefte hata alınırsa işlem durur ve yeniden denemede daha önce biten dosyalar atlanır. Kuruluşun hedef kaydı bu komutta değişmez.
