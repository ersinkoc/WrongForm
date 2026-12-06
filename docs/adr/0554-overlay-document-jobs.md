# ADR 0554 — Yanıt belgesi işinde ikili PDF yerleşimi

Durum: Kabul edildi

## Bağlam

Yanıttan üretim, şablonun kuyruğa alınan sürümündeki kaynak PDF ve yerleşimlerle yapılmalı.

## Karar

İşçi, sürümü ve aynı formun temiz, özeti doğrulanan özel PDF dosyasını okur. Tasarlanmış yerleşimin basılabilir WFX kapsamı ve özel yanıt görselleri kullanılır. Mevcut renderer imajıyla aynı Noto aileleri standart işçi imajında bulunur. İkili PDF yerleşim sağlayıcısı kaynakla birlikte bu baytları alır. Doğrulama QR'ı yalnız sürüm gerektirirse üretim adresi alır.

## Sonuçlar

Çıktı mevcut revizyon, hook, erişim, dosya ve özet doğrulaması kurallarından geçer. PDF/A tercihi otomatik belgeler için uygulanır. Kaynağın fiziksel ölçüleri şablonun parçası olarak korunur.
